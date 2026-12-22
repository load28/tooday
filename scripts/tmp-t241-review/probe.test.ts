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
import { testDatabase, withFailingUserUpdate } from '#bff/platform/db/testing';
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

  const { id: userId } = await new SqlUserStore(db).create({ email: EMAIL, password: PASSWORD, name: '변경' });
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


const show = (name: string, value: unknown) => console.log(`PROBE ${name} ${JSON.stringify(value)}`);
const tokensOf = async (res: Response) => ((await res.clone().json()) as { result: { data: Tokens } }).result.data;

describe('리뷰 탐침', () => {
  beforeEach(() => {
    setSystemTime(new Date());
  });
  afterEach(() => {
    setSystemTime();
  });

  it('P1 다시 읽기를 통과한 로그인 + 변경의 세션 폐기 실패', async () => {
    const { a, b, sessionCount } = await cluster();
    const mine = await loggedIn(b);
    b.refreshTokens.revokeAllForUser = () => Promise.reject(new Error('redis down'));
    const held = holdOnce(a.users.isPasswordCurrent.bind(a.users), 'after');
    a.users.isPasswordCurrent = held.run;
    const { late, during } = await overlapping(held, () => a.login(PASSWORD), () => b.changePassword(mine));
    const stolen = await tokensOf(late);
    show('P1', {
      login: late.status,
      change: during.status,
      access: await accessStatuses([a, b], [stolen]),
      refresh: await b.refreshStatus(stolen),
      sessions: await sessionCount(),
    });
  });

  it('P2 다시 읽기를 통과한 로그인 + 변경의 세션 폐기 성공', async () => {
    const { a, b, sessionCount } = await cluster();
    const mine = await loggedIn(b);
    const held = holdOnce(a.users.isPasswordCurrent.bind(a.users), 'after');
    a.users.isPasswordCurrent = held.run;
    const { late, during } = await overlapping(held, () => a.login(PASSWORD), () => b.changePassword(mine));
    const stolen = await tokensOf(late);
    show('P2', {
      login: late.status,
      change: during.status,
      access: await accessStatuses([a, b], [stolen]),
      refresh: await b.refreshStatus(stolen),
      sessions: await sessionCount(),
    });
  });

  for (const point of ['before', 'after'] as const) {
    it(`P3 로그인과 계정 삭제 — 다시 읽기 ${point}`, async () => {
      const { a, b, sessionCount } = await cluster();
      const mine = await loggedIn(b);
      const held = holdOnce(a.users.isPasswordCurrent.bind(a.users), point);
      a.users.isPasswordCurrent = held.run;
      const { late, during } = await overlapping(held, () => a.login(PASSWORD), () => b.deleteAccount(mine));
      const tokens = late.status === 200 ? await tokensOf(late) : null;
      show(`P3 ${point}`, {
        login: await refusal(late),
        delete: during.status,
        access: tokens && (await accessStatuses([a, b], [tokens])),
        refresh: tokens && (await b.refreshStatus(tokens)),
        sessions: await sessionCount(),
      });
    });
  }

  it('P4 삭제 도중(세션 폐기 뒤, 행 삭제 전) 끝난 로그인', async () => {
    const { a, b, sessionCount } = await cluster();
    const mine = await loggedIn(b);
    const held = holdOnce(b.users.deleteAccount.bind(b.users), 'before');
    b.users.deleteAccount = held.run;
    const { late, during } = await overlapping(held, () => b.deleteAccount(mine), () => a.login(PASSWORD));
    const tokens = await tokensOf(during);
    show('P4', {
      delete: late.status,
      login: during.status,
      access: await accessStatuses([a, b], [tokens]),
      refresh: await a.refreshStatus(tokens),
      sessions: await sessionCount(),
    });
  });

  it('P5 거절하는 로그인의 폐기 실패', async () => {
    const { a, b, sessionCount } = await cluster();
    const mine = await loggedIn(b);
    a.refreshTokens.revoke = () => Promise.reject(new Error('redis down'));
    const { late } = await overlapping(holdHasher(a, 'verify'), () => a.login(PASSWORD), () => b.changePassword(mine));
    show('P5', { login: await refusal(late), sessions: await sessionCount(), messages: a.messages });
  });

  it('P6 거절된 삭제 뒤 남은 세션', async () => {
    const { a, b, sseClosures, sessionCount } = await cluster();
    const { mine, other } = await twoDevices({ a, b });
    const { late, during } = await overlapping(
      holdHasher(a, 'verify'),
      () => a.deleteAccount(mine),
      async () => changed(await b.changePassword(other)),
    );
    show('P6', {
      delete: late.status,
      fresh: await accessStatuses([a, b], [during]),
      sessions: await sessionCount(),
      sse: sseClosures.length,
      messages: a.messages,
    });
  });

  it('P7 변경의 UPDATE와 폐기 사이에 새 비밀번호로 끝난 로그인', async () => {
    const { a, b, sessionCount } = await cluster();
    const mine = await loggedIn(a);
    const held = holdOnce(a.refreshTokens.revokeAllForUser.bind(a.refreshTokens), 'before');
    a.refreshTokens.revokeAllForUser = held.run;
    const { late, during } = await overlapping(held, () => a.changePassword(mine), () => b.login(NEW_PASSWORD));
    show('P7', {
      change: late.status,
      login: during.status,
      access: await accessStatuses([a, b], [await tokensOf(during)]),
      sessions: await sessionCount(),
    });
  });

  it('P8 변경 도중 계정이 지워짐', async () => {
    const { a, b, sessionCount } = await cluster();
    const { mine, other } = await twoDevices({ a, b });
    const { late, during } = await overlapping(
      holdHasher(a, 'hash'),
      () => a.changePassword(mine),
      () => b.deleteAccount(other),
    );
    show('P8', { change: await refusal(late), delete: during.status, sessions: await sessionCount() });
  });

  it('P9 같은 삭제 요청 두 번', async () => {
    const { a, b } = await cluster();
    const mine = await loggedIn(a);
    const { late, during } = await overlapping(
      holdHasher(a, 'verify'),
      () => a.deleteAccount(mine),
      () => b.deleteAccount(mine),
    );
    show('P9', { late: await refusal(late), first: during.status });
  });

  it('P10 로그인 시간과 다시 읽기 시간', async () => {
    setSystemTime();
    const { db } = await cluster();
    const users = new SqlUserStore(db);
    const timed = async (run: () => Promise<unknown>, times: number) => {
      const spent: number[] = [];
      for (let i = 0; i < times; i += 1) {
        const from = performance.now();
        await run();
        spent.push(performance.now() - from);
      }
      spent.sort((x, y) => x - y);
      return { p50: spent[Math.floor(times / 2)]?.toFixed(3), p95: spent[Math.floor(times * 0.95)]?.toFixed(3) };
    };
    const credentials = await users.verifyCredentials({ email: EMAIL, password: PASSWORD });
    if (!credentials) throw new Error('확인 실패');
    show('P10', {
      wrong: await timed(() => users.verifyCredentials({ email: EMAIL, password: 'wrong' }), 60),
      missing: await timed(() => users.verifyCredentials({ email: OTHER_EMAIL, password: 'wrong' }), 60),
      wrong2: await timed(() => users.verifyCredentials({ email: EMAIL, password: 'wrong' }), 60),
      missing2: await timed(() => users.verifyCredentials({ email: OTHER_EMAIL, password: 'wrong' }), 60),
      reread: await timed(() => users.isPasswordCurrent(credentials.verified), 300),
    });
  }, 120_000);
});
