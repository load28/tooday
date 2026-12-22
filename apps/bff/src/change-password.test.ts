import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import type { PasswordHasher } from '#bff/modules/auth/password';
import { unboundedPasswordHasher } from '#bff/modules/auth/password';
import { CachedSessionCutoffUserStore, RedisSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
} from '#bff/modules/task/adapters/memory';
import { SqlTaskStore } from '#bff/modules/task/adapters/sql';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { loadConfig } from '#bff/platform/config';
import { storedAuditEvents, testDatabase, withFailingUserUpdate } from '#bff/platform/db/testing';
import type { Logger } from '#bff/platform/logging';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';

const config = loadConfig({ NODE_ENV: 'test' });
const EMAIL = 'change-password@tooday.app';
const OTHER_EMAIL = 'someone-else@tooday.app';
const PASSWORD = 'tooday-change-password-old';
const NEW_PASSWORD = 'tooday-change-password-new';
const THIRD_PASSWORD = 'tooday-change-password-third';

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

async function cluster() {
  const db = await testDatabase();
  const redis = await testRedis();
  const broker = new InMemorySyncBroker();
  const sseClosures: string[] = [];
  broker.onSessionsRevoked((userId) => void sseClosures.push(userId));
  const counter = new InMemorySyncCounter();
  const tasks = new InMemoryTaskStore(counter, config.quotas.tasksPerUser);
  const projects = new InMemoryProjectStore(counter, config.quotas.projectsPerUser);

  const exposed: string[] = [];

  const instance = () => {
    const messages: string[] = [];
    const record: Logger['info'] = (message, fields) => {
      messages.push(message);
      exposed.push(JSON.stringify({ message, fields }));
    };
    const logger: Logger = { info: record, warn: record, error: record };
    const cutoffCache = new RedisSessionCutoffCache(redis, config.sessionCutoffCacheTtlMs);
    const refreshTokens = new RedisRefreshTokenStore({
      redis,
      idleTtlMs: config.refreshIdleTtlMs,
      absoluteTtlMs: config.refreshAbsoluteTtlMs,
    });
    const limiter = new MemoryRateLimiter();
    const hasher: PasswordHasher = { ...unboundedPasswordHasher };
    const users = new CachedSessionCutoffUserStore(new SqlUserStore(db, hasher), cutoffCache, { logger, writeRetryDelaysMs: [] });
    const app = createApp({
      config,
      users,
      userReader: new SqlUserReader(db),
      refreshTokens,
      accessTokens: createAccessTokenService({ secret: config.jwtSecret, ttlMs: config.accessTtlMs }),
      tasks,
      projects,
      taskSync: new InMemoryTaskSyncReader(tasks, projects),
      sync: broker,
      revocations: broker,
      logger,
      rateLimiters: { memory: limiter, open: limiter },
    });
    const post = async (procedure: string, input: unknown, accessToken?: string) => {
      const res = await app.request(`${TRPC_ENDPOINT}/${procedure}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND,
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(input),
      });
      exposed.push(await res.clone().text());
      return res;
    };
    return {
      messages,
      hasher,
      users,
      cutoffCache,
      refreshTokens,
      login: (password: string, email = EMAIL) => post('auth.login', { email, password }),
      changePassword: ({ accessToken }: Tokens, { from = PASSWORD, to = NEW_PASSWORD } = {}) =>
        post('auth.changePassword', { currentPassword: from, newPassword: to }, accessToken),
      deleteAccount: ({ accessToken }: Tokens) => post('auth.deleteAccount', { password: PASSWORD }, accessToken),
      logoutAll: ({ accessToken }: Tokens) => post('auth.logoutAll', undefined, accessToken),
      accessStatus: async ({ accessToken }: Tokens) => {
        const headers = { Authorization: `Bearer ${accessToken}` };
        return (await app.request(`${TRPC_ENDPOINT}/auth.getCurrentUser`, { headers })).status;
      },
      refreshStatus: async ({ refreshToken }: Tokens) => (await post('auth.refresh', { refreshToken })).status,
    };
  };

  const { id: userId } = await new SqlUserStore(db).create({ email: EMAIL, password: PASSWORD, name: '변경', requestId: null });
  const storedPasswordVersion = async () => {
    const { password_hash: passwordHash } = await db
      .selectFrom('users')
      .select('password_hash')
      .where('id', '=', userId)
      .executeTakeFirstOrThrow();
    return new Bun.CryptoHasher('sha256').update(passwordHash).digest('hex');
  };
  return {
    db,
    userId,
    a: instance(),
    b: instance(),
    exposed,
    sseClosures,
    storedPasswordVersion,
    sessionCount: async () => (await redis.keys('session:*')).length,
  };
}

type Instance = Awaited<ReturnType<typeof cluster>>['a'];

async function loggedIn(instance: Instance, password = PASSWORD): Promise<Tokens> {
  const res = await instance.login(password);
  expect(res.status).toBe(200);
  const { result } = (await res.json()) as { result: { data: Tokens } };
  return result.data;
}

async function changed(res: Response): Promise<Tokens> {
  expect(res.status).toBe(200);
  const { result } = (await res.json()) as { result: { data: { tokens: Tokens } } };
  return result.data.tokens;
}

async function refusal(res: Response) {
  const body = await res.text();
  const { error } = JSON.parse(body) as { error?: { data?: { appCode?: string } } };
  return {
    status: res.status,
    appCode: error?.data?.appCode,
    cookies: res.headers.getSetCookie().length,
    hasToken: body.includes('accessToken'),
  };
}

function holdOnce<Args extends unknown[], Result>(run: (...args: Args) => Promise<Result>, point: 'before' | 'after') {
  const reached = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  let calls = 0;
  const hold = () => {
    reached.resolve();
    return released.promise;
  };
  return {
    reached: reached.promise,
    release: () => released.resolve(),
    run: async (...args: Args): Promise<Result> => {
      calls += 1;
      const first = calls === 1;
      if (first && point === 'before') await hold();
      const result = await run(...args);
      if (first && point === 'after') await hold();
      return result;
    },
  };
}

async function overlapping<Between>(
  held: { reached: Promise<void>; release: () => void },
  start: () => Promise<Response>,
  between: () => Promise<Between>,
) {
  const started = start();
  await held.reached;
  const during = await between();
  held.release();
  return { late: await started, during };
}

function holdHasher({ hasher }: Instance, method: 'verify' | 'hash') {
  if (method === 'verify') {
    const held = holdOnce(hasher.verify, 'after');
    hasher.verify = held.run;
    return held;
  }
  const held = holdOnce(hasher.hash, 'after');
  hasher.hash = held.run;
  return held;
}

function holdIssue({ refreshTokens }: Instance, point: 'before' | 'after') {
  const held = holdOnce(refreshTokens.issue.bind(refreshTokens), point);
  refreshTokens.issue = held.run;
  return held;
}

async function twoDevices({ a, b }: { a: Instance; b: Instance }) {
  const devices = { mine: await loggedIn(a), other: await loggedIn(b) };
  expect(await accessStatuses([a, b], Object.values(devices))).toEqual([200, 200, 200, 200]);
  return devices;
}

async function twoDevicesFiveSecondsAgo(instances: { a: Instance; b: Instance }) {
  setSystemTime(new Date(Date.now() - 5_000));
  try {
    return await twoDevices(instances);
  } finally {
    setSystemTime();
  }
}

const accessStatuses = (instances: Instance[], devices: Tokens[]) =>
  Promise.all(instances.flatMap((instance) => devices.map((device) => instance.accessStatus(device))));

const loginStatuses = async (instance: Instance) => ({
  oldPassword: (await instance.login(PASSWORD)).status,
  newPassword: (await instance.login(NEW_PASSWORD)).status,
});

describe.skipIf(!redisTestUrl)('비밀번호 변경이 중간에 실패할 때 남는 상태 (PostgreSQL·Redis, 인스턴스 2개)', () => {
  afterEach(() => {
    setSystemTime();
  });

  for (const column of ['password_hash', 'sessions_valid_after'] as const) {
    it(`PostgreSQL이 ${column} 쓰기에서 실패하면 500이고, 옛 비밀번호와 옛 세션이 그대로다`, async () => {
      const { db, a, b } = await cluster();
      const { mine, other } = await twoDevicesFiveSecondsAgo({ a, b });

      const res = await withFailingUserUpdate(db, column, () => a.changePassword(mine));

      expect(res.status).toBe(500);
      expect(await loginStatuses(b)).toEqual({ oldPassword: 200, newPassword: 401 });
      expect(await accessStatuses([a, b], [mine, other])).toEqual([200, 200, 200, 200]);
      expect(await b.refreshStatus(other)).toBe(200);
      expect(a.messages).not.toContain('auth_password_changed');
    });
  }

  it('PostgreSQL에 쓴 뒤 세션 폐기가 실패하면 500이고, 새 비밀번호만 통하며 옛 세션은 무효화 시각으로 거부된다', async () => {
    const { a, b } = await cluster();
    const { mine, other } = await twoDevicesFiveSecondsAgo({ a, b });
    a.refreshTokens.revokeAllForUser = () => Promise.reject(new Error('redis down'));

    expect((await a.changePassword(mine)).status).toBe(500);

    expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 200 });
    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
    expect([await a.refreshStatus(mine), await b.refreshStatus(other)]).toEqual([401, 401]);
    expect(a.messages).not.toContain('auth_password_changed');
  });

  it('PostgreSQL에 쓴 뒤 캐시 쓰기가 실패해도 200이고, 옛 세션은 폐기되어 거부된다', async () => {
    const { a, b } = await cluster();
    const { mine, other } = await twoDevicesFiveSecondsAgo({ a, b });
    a.cutoffCache.set = () => Promise.reject(new Error('redis down'));

    expect((await a.changePassword(mine)).status).toBe(200);

    expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 200 });
    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
    expect(a.messages).toContain('session_cutoff_cache_write_failed');
    expect(a.messages).toContain('auth_password_changed');
  });

  it('새 세션 발급이 실패하면 500이고, 새 비밀번호만 통하며 옛 세션은 모두 끝나 있다', async () => {
    const { a, b } = await cluster();
    const { mine, other } = await twoDevicesFiveSecondsAgo({ a, b });
    a.refreshTokens.issue = () => Promise.reject(new Error('redis down'));

    expect((await a.changePassword(mine)).status).toBe(500);

    expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 200 });
    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
    expect(a.messages).toContain('auth_password_changed');
  });

  it('모두 성공하면 변경과 같은 초에 만든 옛 세션도 끝나고, 같은 초에 발급한 새 세션은 두 인스턴스에서 통한다', async () => {
    const { a, b } = await cluster();
    setSystemTime(new Date());
    const { mine, other } = await twoDevices({ a, b });

    const fresh = await changed(await a.changePassword(mine));

    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
    expect(await accessStatuses([a, b], [fresh])).toEqual([200, 200]);
    expect(await b.refreshStatus(fresh)).toBe(200);
    expect(a.messages).toContain('auth_password_changed');
  });
});

describe.skipIf(!redisTestUrl)('확인한 비밀번호가 그사이 바뀐 요청 (PostgreSQL·Redis, 인스턴스 2개, 같은 초)', () => {
  beforeEach(() => {
    setSystemTime(new Date());
  });

  afterEach(() => {
    setSystemTime();
  });

  const rejectedLogin = { status: 401, appCode: 'INVALID_CREDENTIALS', cookies: 0, hasToken: false };
  const rejectedPassword = { status: 403, appCode: 'INVALID_PASSWORD', cookies: 0, hasToken: false };

  const moments = [
    { moment: '옛 비밀번호 확인을 마친 뒤', hold: (instance: Instance) => holdHasher(instance, 'verify') },
    { moment: '세션을 발급하기 직전에', hold: (instance: Instance) => holdIssue(instance, 'before') },
    { moment: '세션을 발급한 직후에', hold: (instance: Instance) => holdIssue(instance, 'after') },
  ];
  for (const { moment, hold } of moments) {
    it(`로그인이 ${moment} 비밀번호가 바뀌면 401이고, 토큰도 세션도 남지 않는다`, async () => {
      const { a, b, exposed, storedPasswordVersion, sessionCount } = await cluster();
      const mine = await loggedIn(b);
      const oldVersion = await storedPasswordVersion();

      const { late, during: fresh } = await overlapping(
        hold(a),
        () => a.login(PASSWORD),
        async () => changed(await b.changePassword(mine)),
      );

      expect({ ...(await refusal(late)), sessions: await sessionCount() }).toEqual({ ...rejectedLogin, sessions: 1 });
      expect(await accessStatuses([a, b], [fresh])).toEqual([200, 200]);
      expect(a.messages).toContain('auth_login_failed');
      expect(a.messages).not.toContain('auth_login_succeeded');
      for (const version of [oldVersion, await storedPasswordVersion()]) expect(exposed.join('\n')).not.toContain(version);
    });
  }

  for (const method of ['verify', 'hash'] as const) {
    it(`비밀번호 변경이 ${method}를 마친 뒤 다른 변경이 먼저 끝나면 403이고, 먼저 끝난 비밀번호와 세션이 남는다`, async () => {
      const { a, b, exposed, sseClosures, storedPasswordVersion, sessionCount } = await cluster();
      const { mine, other } = await twoDevices({ a, b });
      const oldVersion = await storedPasswordVersion();

      const { late, during: fresh } = await overlapping(
        holdHasher(a, method),
        () => a.changePassword(mine, { to: THIRD_PASSWORD }),
        async () => changed(await b.changePassword(other)),
      );

      expect({ ...(await refusal(late)), sessions: await sessionCount() }).toEqual({ ...rejectedPassword, sessions: 1 });
      expect(await accessStatuses([a, b], [fresh])).toEqual([200, 200]);
      expect(sseClosures).toHaveLength(1);
      expect(a.messages).not.toContain('auth_password_changed');
      expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 200 });
      expect((await b.login(THIRD_PASSWORD)).status).toBe(401);
      for (const version of [oldVersion, await storedPasswordVersion()]) expect(exposed.join('\n')).not.toContain(version);
    });
  }

  for (const [point, moment] of [
    ['before', '발급하기 직전에'],
    ['after', '발급한 직후에'],
  ] as const) {
    it(`비밀번호를 바꾸고 새 세션을 ${moment} 비밀번호가 또 바뀌면 401이고, 이 기기의 세션은 남지 않는다`, async () => {
      const { a, b, sessionCount } = await cluster();
      const mine = await loggedIn(a);

      const { late, during: fresh } = await overlapping(
        holdIssue(a, point),
        () => a.changePassword(mine),
        async () => changed(await b.changePassword(await loggedIn(b, NEW_PASSWORD), { from: NEW_PASSWORD, to: THIRD_PASSWORD })),
      );

      const cookies = late.headers.getSetCookie();
      expect(cookies.length).toBeGreaterThan(0);
      for (const cookie of cookies) expect(cookie).toContain('Max-Age=0');
      expect({ ...(await refusal(late)), sessions: await sessionCount() }).toEqual({
        status: 401,
        appCode: 'UNAUTHENTICATED',
        cookies: cookies.length,
        hasToken: false,
        sessions: 1,
      });
      expect(a.messages).toContain('auth_password_changed');
      expect(await accessStatuses([a, b], [fresh])).toEqual([200, 200]);
      expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 401 });
      expect((await b.login(THIRD_PASSWORD)).status).toBe(200);
    });
  }

  it('계정 삭제가 옛 비밀번호 확인을 마친 뒤 비밀번호가 바뀌면 403이고, 세션은 모두 끝나지만 계정과 태스크가 남아 새 비밀번호로 쓸 수 있다', async () => {
    const { db, userId, a, b, exposed, storedPasswordVersion, sessionCount } = await cluster();
    const { mine, other } = await twoDevices({ a, b });
    const oldVersion = await storedPasswordVersion();
    const task = { title: '남아야 할 일', projectId: null, date: '2026-07-04', startAt: '10:00', durationMin: 30 };
    await new SqlTaskStore(db).create({ userId, ...task });
    const { late } = await overlapping(
      holdHasher(a, 'verify'),
      () => a.deleteAccount(mine),
      async () => changed(await b.changePassword(other)),
    );

    const users = await db.selectFrom('users').select('id').execute();
    const tasks = await db.selectFrom('tasks').select('title').execute();
    expect({ ...(await refusal(late)), sessions: await sessionCount(), users, tasks }).toEqual({
      ...rejectedPassword,
      sessions: 0,
      users: [{ id: userId }],
      tasks: [{ title: task.title }],
    });
    expect(a.messages).not.toContain('auth_account_deleted');
    expect((await storedAuditEvents(db)).map((row) => row.event)).toEqual([
      'auth_signup',
      'auth_password_changed',
      'auth_account_delete_started',
    ]);
    const sessions = [await loggedIn(a, NEW_PASSWORD), await loggedIn(b, NEW_PASSWORD)];
    expect(await accessStatuses([a, b], sessions)).toEqual([200, 200, 200, 200]);
    for (const version of [oldVersion, await storedPasswordVersion()]) expect(exposed.join('\n')).not.toContain(version);
  });

  it('비밀번호를 다시 확인하지 못하면 로그인과 비밀번호 변경은 500이고, 토큰을 내주지 않는다', async () => {
    const { a, b } = await cluster();
    const mine = await loggedIn(b);
    a.users.isPasswordCurrent = () => Promise.reject(new Error('db down'));

    const unverified = { status: 500, cookies: 0, hasToken: false };
    expect(await refusal(await a.login(PASSWORD))).toMatchObject(unverified);
    expect(a.messages).not.toContain('auth_login_succeeded');
    expect(await refusal(await a.changePassword(mine))).toMatchObject(unverified);
    expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 200 });
  });

  it('로그인하는 사이 다른 사용자가 비밀번호를 바꿔도 로그인은 성공한다', async () => {
    const { db, a, b } = await cluster();
    await new SqlUserStore(db).create({ email: OTHER_EMAIL, password: PASSWORD, name: '다른 사용자', requestId: null });
    const mine = await loggedIn(b);

    const { late } = await overlapping(
      holdHasher(a, 'verify'),
      () => a.login(PASSWORD, OTHER_EMAIL),
      async () => changed(await b.changePassword(mine)),
    );

    expect(late.status).toBe(200);
    expect(a.messages).toContain('auth_login_succeeded');
  });

  it('로그인하는 사이 모든 기기에서 로그아웃해도 비밀번호가 그대로면 로그인은 성공하고 두 인스턴스에서 통한다', async () => {
    const { a, b } = await cluster();
    const mine = await loggedIn(b);

    const { late, during } = await overlapping(
      holdHasher(a, 'verify'),
      () => a.login(PASSWORD),
      () => b.logoutAll(mine),
    );

    expect([late.status, during.status]).toEqual([200, 200]);
    const { result } = (await late.json()) as { result: { data: Tokens } };
    expect(await accessStatuses([a, b], [result.data])).toEqual([200, 200]);
    expect(await accessStatuses([a, b], [mine])).toEqual([401, 401]);
  });

  it('겹친 요청이 없으면 계정 삭제는 성공하고, 두 인스턴스에서 세션과 비밀번호가 모두 거부된다', async () => {
    const { db, a, b } = await cluster();
    const { mine, other } = await twoDevices({ a, b });

    expect((await a.deleteAccount(mine)).status).toBe(200);

    expect(a.messages).toContain('auth_account_deleted');
    expect(await db.selectFrom('users').select('id').execute()).toEqual([]);
    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
    expect([(await a.login(PASSWORD)).status, (await b.login(PASSWORD)).status]).toEqual([401, 401]);
  });
});
