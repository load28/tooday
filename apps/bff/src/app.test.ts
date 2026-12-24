import { beforeEach, describe, expect, it, jest, setSystemTime, spyOn } from 'bun:test';
import {
  appConfigResponseSchema,
  authResponseSchema,
  CLIENT_KIND_HEADER,
  changePasswordResponseSchema,
  currentUserResponseSchema,
  NATIVE_CLIENT_KIND,
  PROJECT_NAME_MAX_LENGTH,
  projectSchema,
  refreshResponseSchema,
  SYNC_CURSOR_MAX,
  SYNC_EVENTS_PATH,
  syncChangesResponseSchema,
  TASK_DURATION_MAX_MIN,
  TASK_TITLE_MAX_LENGTH,
  type TaskRangeRequest,
  TRPC_ENDPOINT,
  taskInsightsResponseSchema,
  taskRangeResponseSchema,
  taskSchema,
} from '@tooday/shared';
import type { RedisClient } from 'bun';
import * as v from 'valibot';
import type { AppDeps } from '#bff/app';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { serializeAccessCookie, serializeAuthCookieRemovals, serializeRefreshCookie } from '#bff/modules/auth/cookies';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import type { BffConfig } from '#bff/platform/config';
import { testConfig } from '#bff/platform/config/testing';
import { ownerDatabase, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import { DOMAIN_ERROR_CODES } from '#bff/platform/errors';
import type { Logger } from '#bff/platform/logging';
import { createReadiness, type Readiness } from '#bff/platform/readiness';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { recordingLogger, silentLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';
import { CACHE_DIRECTIVES_BY_PATH, PRIVATE_CACHE_CONTROL, serializePublicCacheControl } from '#bff/trpc/cache';

function setup(overrides: Partial<BffConfig> = {}, deps: Partial<Pick<AppDeps, 'logger' | 'refreshTokens' | 'readiness'>> = {}) {
  const config = testConfig(overrides);
  const stores = memoryStores(config);
  const sync = new InMemorySyncBroker({ logger: silentLogger });
  const app = testApp({ config, ...stores, sync, ...deps });
  return { app, config, sync, users: stores.users };
}

type TestApp = ReturnType<typeof setup>['app'];

async function setupSql(overrides: Partial<BffConfig> = {}, deps: Partial<Pick<AppDeps, 'logger'>> = {}) {
  const config = testConfig(overrides);
  const db = await testDatabase();
  const refreshTokens = new SqlRefreshTokenStore({
    db,
    idleTtlMs: config.refreshIdleTtlMs,
    absoluteTtlMs: config.refreshAbsoluteTtlMs,
    reuseGraceMs: config.refreshReuseGraceMs,
  });
  const app = testApp({
    config,
    users: new SqlUserStore(db),
    userReader: new SqlUserReader(db),
    refreshTokens,
    tasks: new SqlTaskStore(db, config.quotas.tasksPerUser),
    projects: new SqlProjectStore(db, config.quotas.projectsPerUser),
    taskSync: new SqlTaskSyncReader(db),
    ...deps,
  });
  return { app, config, db, refreshTokens };
}

const SIGNUP_BODY = { email: 'test@tooday.app', password: 'tooday-pass-123', name: '테스터' };

function trpcPath(procedure: string): string {
  return `${TRPC_ENDPOINT}/${procedure}`;
}

// T051-A(v1.2): 토큰은 `X-Client: native` 요청에만 본문으로 온다. 토큰을 받아 Bearer로 쓰는 테스트는
// 이 헤더를 싣는다(네이티브 경로). 웹(쿠키만) 경로는 auth-abuse.test.ts가 검증한다.
const NATIVE_CLIENT_HEADERS = { [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };

/** 네이티브 응답 — 토큰이 반드시 실린다 */
const nativeAuthResponseSchema = v.object({
  ...authResponseSchema.entries,
  accessToken: v.string(),
  refreshToken: v.string(),
});

const nativeRefreshResponseSchema = v.object({
  ...refreshResponseSchema.entries,
  accessToken: v.string(),
  refreshToken: v.string(),
});

const createProjectResponseSchema = v.object({ project: projectSchema, syncSeq: v.number() });

function postJson({ input, headers = {} }: { input?: unknown; headers?: Record<string, string> } = {}): RequestInit {
  return {
    method: 'POST',
    // 브라우저는 POST에 Origin을 싣는다 — 쿠키 요청의 CSRF Origin 검사를 통과하는 기본값
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', ...headers },
    body: input === undefined ? undefined : JSON.stringify(input),
  };
}

function accessCookieHeader({ config, token }: { config: BffConfig; token: string }): string {
  return `${config.accessCookieName}=${token}`;
}

function refreshCookieHeader({ config, token }: { config: BffConfig; token: string }): string {
  return `${config.refreshCookieName}=${token}`;
}

const trpcSuccessEnvelopeSchema = v.object({ result: v.object({ data: v.unknown() }) });

async function unwrapTrpcData<TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>({
  res,
  schema,
}: {
  res: Response;
  schema: TSchema;
}): Promise<v.InferOutput<TSchema>> {
  const envelope = v.parse(trpcSuccessEnvelopeSchema, await res.json());
  const data = v.parse(schema, envelope.result.data);
  expect(data).toStrictEqual(envelope.result.data);
  return data;
}

async function signup(app: TestApp) {
  const res = await app.request(trpcPath('auth.signup'), postJson({ input: SIGNUP_BODY, headers: NATIVE_CLIENT_HEADERS }));
  const { user, accessToken, refreshToken } = await unwrapTrpcData({ res, schema: nativeAuthResponseSchema });
  // token = 액세스 JWT(Bearer 인증용). refreshToken = 회전용 불투명 토큰.
  return { res, user, token: accessToken, refreshToken, setCookies: res.headers.getSetCookie() };
}

describe('health', () => {
  it('상태를 반환한다', async () => {
    const { app } = setup();
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });
});

describe('ready (T056)', () => {
  it('점검이 통과하면 200', async () => {
    const readiness = createReadiness([{ name: 'database', required: true, run: async () => {} }], { logger: silentLogger });
    const { app } = setup({}, { readiness });
    const res = await app.request('/ready');
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ ready: true, draining: false, checks: { database: 'ok' } });
  });

  it('종료 중이면 503 — liveness(/health)는 그대로 200', async () => {
    const readiness = createReadiness([{ name: 'database', required: true, run: async () => {} }], { logger: silentLogger });
    const { app } = setup({}, { readiness });
    readiness.markDraining();
    expect((await app.request('/ready')).status).toBe(503);
    expect((await app.request('/health')).status).toBe(200);
  });
});

describe('처리되지 않은 오류 (onError)', () => {
  it('500으로 답하고 경로·오류 message·stack을 남긴다 — message에 오류 이름은 넣지 않는다', async () => {
    const { lines, logger } = recordingLogger();
    const failure = new TypeError('ready boom');
    const readiness: Readiness = { markDraining: () => {}, draining: false, check: () => Promise.reject(failure) };
    const { app } = setup({}, { logger, readiness });

    expect((await app.request('/ready')).status).toBe(500);
    expect(lines).toEqual([
      { level: 'error', message: 'unhandled_error', fields: { path: '/ready', message: 'ready boom', stack: failure.stack } },
    ]);
  });
});

describe('auth.signup', () => {
  it('유저를 생성하고 액세스·리프레시 쿠키와 토큰 쌍을 함께 내려준다', async () => {
    const { app, config } = setup();
    const { res, user, token, refreshToken, setCookies } = await signup(app);

    expect(res.status).toBe(200);
    expect(user).toMatchObject({ email: 'test@tooday.app', name: '테스터' });
    expect(token.split('.')).toHaveLength(3); // 액세스는 JWT
    expect(refreshToken).toMatch(/^[0-9a-f]{64}\.[0-9a-f]{64}$/); // 리프레시는 불투명 토큰
    expect(setCookies).toContain(serializeAccessCookie({ config, token }));
    expect(setCookies).toContain(serializeRefreshCookie({ config, token: refreshToken }));
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
  });

  it('중복 이메일이면 409를 반환한다', async () => {
    const { app } = setup();
    await signup(app);
    const res = await app.request(trpcPath('auth.signup'), postJson({ input: SIGNUP_BODY }));
    expect(res.status).toBe(409);
  });

  it('짧은 비밀번호는 400을 반환한다', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('auth.signup'), postJson({ input: { ...SIGNUP_BODY, password: 'short' } }));
    expect(res.status).toBe(400);
  });
});

describe('auth.signup — 가입 키로 이어 가기 (T280)', () => {
  const INPUT = { ...SIGNUP_BODY, signupKey: crypto.randomUUID() };
  const OTHER_KEY = crypto.randomUUID();

  const STORES = [
    {
      store: 'memory',
      open: async (logger: Logger) => {
        const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
        const { app, users } = setup({}, { logger, refreshTokens });
        return { app, refreshTokens, auditEvents: async () => users.auditEvents };
      },
    },
    {
      store: 'sql(postgres)',
      open: async (logger: Logger) => ({ ...(await setupSql({}, { logger })), auditEvents: storedAuditEvents }),
    },
  ];

  describe.each(STORES)('$store', ({ open }) => {
    async function start() {
      const { lines, logger } = recordingLogger();
      const logged = () => lines.map(({ level, message }) => `${level} ${message}`);
      const { app, refreshTokens, auditEvents } = await open(logger);
      const send = (input: object) => app.request(trpcPath('auth.signup'), postJson({ input, headers: NATIVE_CLIENT_HEADERS }));
      const accepted = async (res: Response) => {
        expect(res.status).toBe(200);
        return unwrapTrpcData({ res, schema: nativeAuthResponseSchema });
      };
      const expectRefused = async (input: object) => {
        const res = await send(input);
        expect(res.status).toBe(409);
        expect(res.headers.getSetCookie()).toEqual([]);
      };
      const currentUserOf = async (token: string) => {
        const res = await app.request(trpcPath('auth.getCurrentUser'), { headers: { Authorization: `Bearer ${token}` } });
        return (await unwrapTrpcData({ res, schema: currentUserResponseSchema })).user;
      };
      return { app, refreshTokens, auditEvents, logged, send, accepted, expectRefused, currentUserOf };
    }

    it('세션을 저장하지 못해 실패한 가입을 다시 보내면 그 계정으로 로그인된다', async () => {
      const { refreshTokens, auditEvents, logged, send, accepted, currentUserOf } = await start();
      const issue = spyOn(refreshTokens, 'issue').mockRejectedValue(new Error('redis down'));
      expect((await send(INPUT)).status).toBe(500);
      expect((await send(INPUT)).status).toBe(500);
      const failed = ['warn auth_signup', 'error trpc_internal_error', 'error trpc_internal_error'];
      expect(logged()).toEqual(failed);
      issue.mockRestore();

      const { user, accessToken } = await accepted(await send(INPUT));
      expect(user).toMatchObject({ email: INPUT.email, name: INPUT.name });
      expect(await currentUserOf(accessToken)).toEqual(user);
      expect(logged()).toEqual([...failed, 'warn auth_login_succeeded']);
      expect(await auditEvents()).toMatchObject([{ event: 'auth_signup', userId: user.id }]);
    });

    it('답을 잃은 가입을 다시 보내면 몇 번이든 같은 계정이고, 앞의 세션도 산다', async () => {
      const { send, accepted, currentUserOf } = await start();
      const answers = [];
      for (const signupKey of [INPUT.signupKey, INPUT.signupKey, INPUT.signupKey.toUpperCase()]) {
        answers.push(await accepted(await send({ ...INPUT, signupKey })));
      }
      expect(new Set(answers.map(({ user }) => user.id)).size).toBe(1);
      expect(new Set(answers.map(({ refreshToken }) => refreshToken)).size).toBe(3);
      for (const { user, accessToken } of answers) expect(await currentUserOf(accessToken)).toEqual(user);
    });

    it('같은 가입이 겹쳐 와도 모두 같은 계정을 받는다', async () => {
      const { logged, send, accepted } = await start();
      const answers = await Promise.all((await Promise.all([send(INPUT), send(INPUT), send(INPUT)])).map(accepted));
      expect(new Set(answers.map(({ user }) => user.id)).size).toBe(1);
      expect(logged().sort()).toEqual(['warn auth_login_succeeded', 'warn auth_login_succeeded', 'warn auth_signup']);
    });

    it('키나 비밀번호가 다르면 이미 가입된 이메일이다', async () => {
      const { logged, send, accepted, expectRefused } = await start();
      await accepted(await send(INPUT));
      const { signupKey: _key, ...withoutKey } = INPUT;
      await expectRefused(withoutKey);
      await expectRefused({ ...INPUT, signupKey: OTHER_KEY });
      await expectRefused({ ...INPUT, password: 'another-password' });
      expect(logged()).toEqual(['warn auth_signup']);
    });

    it('이름만 다르게 다시 보내면 처음 이름의 계정으로 답한다', async () => {
      const { send, accepted, currentUserOf } = await start();
      const first = await accepted(await send(INPUT));
      const again = await accepted(await send({ ...INPUT, name: '다른 이름' }));
      expect(again.user).toEqual(first.user);
      expect(await currentUserOf(again.accessToken)).toEqual(first.user);
    });

    it('키 없이 가입한 계정에는 이어 주지 않는다', async () => {
      const { send, accepted, expectRefused } = await start();
      await accepted(await send(SIGNUP_BODY));
      await expectRefused(INPUT);
    });

    it('비밀번호를 바꾼 뒤에는 가입 때의 비밀번호로도, 새 비밀번호로도 이어 주지 않는다', async () => {
      const { app, send, accepted, expectRefused } = await start();
      const { accessToken } = await accepted(await send(INPUT));
      const changed = await app.request(
        trpcPath('auth.changePassword'),
        postJson({
          input: { currentPassword: INPUT.password, newPassword: 'another-password' },
          headers: { Authorization: `Bearer ${accessToken}` },
        }),
      );
      expect(changed.status).toBe(200);
      await expectRefused(INPUT);
      await expectRefused({ ...INPUT, password: 'another-password' });
    });

    it('계정을 지운 뒤에는 새 계정을 만든다', async () => {
      const { app, send, accepted } = await start();
      const first = await accepted(await send(INPUT));
      const deleted = await app.request(
        trpcPath('auth.deleteAccount'),
        postJson({ input: { password: INPUT.password }, headers: { Authorization: `Bearer ${first.accessToken}` } }),
      );
      expect(deleted.status).toBe(200);
      expect((await accepted(await send(INPUT))).user.id).not.toBe(first.user.id);
    });
  });

  it('이어 주는 사이 비밀번호가 바뀌면 새 세션을 거두고 이미 가입된 이메일로 답한다', async () => {
    const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
    const { app, users } = setup({}, { refreshTokens });
    const send = () => app.request(trpcPath('auth.signup'), postJson({ input: INPUT }));
    expect((await send()).status).toBe(200);
    const issue = spyOn(refreshTokens, 'issue');
    spyOn(users, 'isPasswordCurrent').mockResolvedValue(false);

    const res = await send();
    expect(res.status).toBe(409);
    expect(res.headers.getSetCookie()).toEqual([]);
    const issued = await Promise.all(issue.mock.results.map(({ value }) => value as ReturnType<typeof refreshTokens.issue>));
    expect(await Promise.all(issued.map(({ sessionId }) => refreshTokens.isSessionLive(sessionId)))).toEqual([false]);
  });

  it('웹에는 토큰 없이 쿠키만 준다', async () => {
    const { app } = setup();
    const send = () => app.request(trpcPath('auth.signup'), postJson({ input: INPUT }));
    await send();
    const res = await send();
    expect(res.headers.getSetCookie()).toHaveLength(2);
    expect(Object.keys(await unwrapTrpcData({ res, schema: authResponseSchema }))).toEqual(['user']);
  });

  it('DB가 실패하면 이어 가기를 묻지 않고 500이다', async () => {
    const { app, users } = setup();
    spyOn(users, 'create').mockRejectedValue(new Error('db down'));
    const verifySignup = spyOn(users, 'verifySignup');
    expect((await app.request(trpcPath('auth.signup'), postJson({ input: INPUT }))).status).toBe(500);
    expect(verifySignup).not.toHaveBeenCalled();
  });

  it('이어 줄 수 있는지 묻다가 DB가 실패하면 이미 가입된 이메일이 아니라 500이고, 다시 보내면 이어진다', async () => {
    const { app, users } = setup();
    const send = () => app.request(trpcPath('auth.signup'), postJson({ input: INPUT }));
    expect((await send()).status).toBe(200);
    const verifySignup = spyOn(users, 'verifySignup').mockRejectedValue(new Error('db down'));
    const failed = await send();
    expect(failed.status).toBe(500);
    expect(failed.headers.getSetCookie()).toEqual([]);
    verifySignup.mockRestore();
    expect((await send()).status).toBe(200);
  });

  it('키가 UUID가 아니면 400이다', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('auth.signup'), postJson({ input: { ...INPUT, signupKey: 'guess' } }));
    expect(res.status).toBe(400);
  });
});

describe('auth.login', () => {
  it('올바른 자격증명이면 쿠키와 토큰 쌍을 내려준다', async () => {
    const { app, config } = setup();
    await signup(app);

    const res = await app.request(
      trpcPath('auth.login'),
      postJson({ input: { email: SIGNUP_BODY.email, password: SIGNUP_BODY.password }, headers: NATIVE_CLIENT_HEADERS }),
    );
    expect(res.status).toBe(200);
    const { accessToken, refreshToken } = await unwrapTrpcData({ res, schema: nativeAuthResponseSchema });
    const setCookies = res.headers.getSetCookie();
    expect(setCookies).toContain(serializeAccessCookie({ config, token: accessToken }));
    expect(setCookies).toContain(serializeRefreshCookie({ config, token: refreshToken }));
  });

  it('비밀번호가 틀리면 401을 반환한다', async () => {
    const { app } = setup();
    await signup(app);

    const res = await app.request(
      trpcPath('auth.login'),
      postJson({ input: { email: SIGNUP_BODY.email, password: 'wrong-password' } }),
    );
    expect(res.status).toBe(401);
  });
});

describe('auth.getCurrentUser — 인증 (쿠키 + 헤더 이중 지원)', () => {
  it('쿠키 방식으로 접근할 수 있다', async () => {
    const { app, config } = setup();
    const { token } = await signup(app);

    const res = await app.request(trpcPath('auth.getCurrentUser'), {
      headers: { Cookie: accessCookieHeader({ config, token }) },
    });
    expect(res.status).toBe(200);
    const { user } = await unwrapTrpcData({ res, schema: currentUserResponseSchema });
    expect(user?.email).toBe('test@tooday.app');
  });

  it('Authorization Bearer 헤더 방식으로 접근할 수 있다', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const res = await app.request(trpcPath('auth.getCurrentUser'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    const { user } = await unwrapTrpcData({ res, schema: currentUserResponseSchema });
    expect(user?.email).toBe('test@tooday.app');
  });

  it('헤더가 쿠키보다 우선한다', async () => {
    const { app, config } = setup();
    const { token } = await signup(app);

    const res = await app.request(trpcPath('auth.getCurrentUser'), {
      headers: {
        Authorization: 'Bearer invalid-token',
        Cookie: accessCookieHeader({ config, token }),
      },
    });
    expect(res.status).toBe(401);
  });

  it('자격증명이 전혀 없으면(익명) 200 + user null을 반환한다', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('auth.getCurrentUser'));
    expect(res.status).toBe(200);
    const { user } = await unwrapTrpcData({ res, schema: currentUserResponseSchema });
    expect(user).toBeNull();
  });

  it('리프레시 쿠키만 있고 액세스가 없으면 401을 반환한다(만료 세션 복구 경로)', async () => {
    const { app, config } = setup();
    const res = await app.request(trpcPath('auth.getCurrentUser'), {
      headers: { Cookie: `${config.refreshCookieName}=some-refresh-token` },
    });
    expect(res.status).toBe(401);
  });

  it('만료된 액세스 토큰은 401을 반환한다', async () => {
    const { app } = setup({ accessTtlMs: -60_000 });
    const { token } = await signup(app);

    const res = await app.request(trpcPath('auth.getCurrentUser'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(401);
  });

  it('프라이빗 응답이므로 캐시되지 않는다', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const res = await app.request(trpcPath('auth.getCurrentUser'), {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
  });
});

describe('HTTP 캐시 정책', () => {
  it('pub.* 쿼리는 경로별 public Cache-Control을 받는다', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('pub.appConfig'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(serializePublicCacheControl(CACHE_DIRECTIVES_BY_PATH['pub.appConfig']));
    const { version } = await unwrapTrpcData({ res, schema: appConfigResponseSchema });
    expect(version).toBeDefined();
  });

  it('pub 외 경로가 섞인 배치 요청은 캐시되지 않는다', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const res = await app.request(`${trpcPath('pub.appConfig,auth.getCurrentUser')}?batch=1`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
  });

  it('존재하지 않는 프로시저 에러 응답은 캐시되지 않는다', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('pub.doesNotExist'));
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
  });
});

describe('task — 메인(오늘) 화면 데이터', () => {
  const RANGE = { from: '2026-07-02', to: '2026-07-08' };
  const TASK_INPUT = { title: '디자인 토큰 정리', projectId: null, date: '2026-07-04', startAt: '10:00', durationMin: 90 };

  function authHeader(token: string): Record<string, string> {
    return { Authorization: `Bearer ${token}` };
  }

  function rangePath(input: TaskRangeRequest = RANGE): string {
    return `${trpcPath('task.range')}?input=${encodeURIComponent(JSON.stringify(input))}`;
  }

  async function fetchRange(app: TestApp, token: string) {
    const res = await app.request(rangePath(), { headers: authHeader(token) });
    return { res, data: await unwrapTrpcData({ res, schema: taskRangeResponseSchema }) };
  }

  async function createProject(app: TestApp, token: string) {
    const res = await app.request(
      trpcPath('task.createProject'),
      postJson({ input: { name: 'TooDay 앱', color: 'blue' }, headers: authHeader(token) }),
    );
    const { project } = await unwrapTrpcData({ res, schema: createProjectResponseSchema });
    return project;
  }

  async function createTask(app: TestApp, token: string, input: Record<string, unknown>) {
    const res = await app.request(trpcPath('task.create'), postJson({ input, headers: authHeader(token) }));
    return res;
  }

  async function signupOther(app: TestApp) {
    const res = await app.request(
      trpcPath('auth.signup'),
      postJson({
        input: { email: 'other@tooday.app', password: 'tooday-pass-123', name: '아더' },
        headers: NATIVE_CLIENT_HEADERS,
      }),
    );
    const data = await unwrapTrpcData({ res, schema: nativeAuthResponseSchema });
    return { ...data, token: data.accessToken };
  }

  it('인증 없이는 401을 반환한다', async () => {
    const { app } = setup();
    const res = await app.request(rangePath());
    expect(res.status).toBe(401);
  });

  it('새 유저의 범위 조회는 빈 목록이다 (프라이빗, no-store)', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const { res, data } = await fetchRange(app, token);
    expect(res.status).toBe(200);
    expect(data).toEqual({ tasks: [], projects: [], cursor: 0 });
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
  });

  it('프로젝트·태스크를 만들면 범위 조회에 함께 내려온다 — 범위 밖은 제외, 날짜·시작시각 정렬', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    await createTask(app, token, { ...TASK_INPUT, title: '오후 작업', projectId: project.id, startAt: '13:30' });
    await createTask(app, token, { ...TASK_INPUT, title: '아침 작업', projectId: project.id, startAt: '07:30' });
    await createTask(app, token, { ...TASK_INPUT, title: '전날 작업', date: '2026-07-03' });
    await createTask(app, token, { ...TASK_INPUT, title: '범위 밖 작업', date: '2026-07-20' });

    const { data } = await fetchRange(app, token);
    expect(data.projects).toEqual([project]);
    expect(data.tasks.map((task) => task.title)).toEqual(['전날 작업', '아침 작업', '오후 작업']);
    expect(data.tasks.every((task) => task.status === 'todo')).toBe(true);
  });

  async function updateTask(app: TestApp, token: string, input: Record<string, unknown>) {
    return app.request(trpcPath('task.update'), postJson({ input, headers: authHeader(token) }));
  }

  it('update가 patch의 필드만 적용한다 — 다른 필드의 의도끼리는 충돌하지 않는다 (필드 단위 LWW)', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const createRes = await createTask(app, token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });
    expect(task.version).toBe(1);

    // 기기 A: 상태만 / 기기 B: 제목만 — 서로 덮지 않고 둘 다 반영된다
    const statusRes = await updateTask(app, token, { id: task.id, patch: { status: 'done' } });
    const { task: afterStatus } = await unwrapTrpcData({ res: statusRes, schema: v.object({ task: taskSchema }) });
    expect(afterStatus).toEqual({ ...task, status: 'done', version: 2 });

    const titleRes = await updateTask(app, token, { id: task.id, patch: { title: '디자인 토큰 정리 v2' } });
    const { task: afterTitle } = await unwrapTrpcData({ res: titleRes, schema: v.object({ task: taskSchema }) });
    expect(afterTitle).toEqual({ ...task, status: 'done', title: '디자인 토큰 정리 v2', version: 3 });

    const { data } = await fetchRange(app, token);
    expect(data.tasks).toEqual([afterTitle]);
  });

  it('같은 필드의 경합은 나중 의도가 이긴다 — 409 없음', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const createRes = await createTask(app, token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });

    const first = await updateTask(app, token, { id: task.id, patch: { status: 'done' } });
    expect(first.status).toBe(200);
    const second = await updateTask(app, token, { id: task.id, patch: { status: 'todo' } });
    expect(second.status).toBe(200);

    const { data } = await fetchRange(app, token);
    expect(data.tasks[0]?.status).toBe('todo');
  });

  it('빈 patch는 400을 반환한다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const createRes = await createTask(app, token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });

    const res = await updateTask(app, token, { id: task.id, patch: {} });
    expect(res.status).toBe(400);
  });

  describe('입력 상한 (T051 C) — tRPC 경계에서 400으로 거부한다', () => {
    it('제목 200자는 생성되고 201자는 400이다', async () => {
      const { app } = setup();
      const { token } = await signup(app);

      const ok = await createTask(app, token, { ...TASK_INPUT, title: 'a'.repeat(TASK_TITLE_MAX_LENGTH) });
      expect(ok.status).toBe(200);
      const tooLong = await createTask(app, token, { ...TASK_INPUT, title: 'a'.repeat(TASK_TITLE_MAX_LENGTH + 1) });
      expect(tooLong.status).toBe(400);
    });

    it('프로젝트 이름 50자는 생성되고 51자는 400이다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const create = (name: string) =>
        app.request(trpcPath('task.createProject'), postJson({ input: { name, color: 'blue' }, headers: authHeader(token) }));

      expect((await create('a'.repeat(PROJECT_NAME_MAX_LENGTH))).status).toBe(200);
      expect((await create('a'.repeat(PROJECT_NAME_MAX_LENGTH + 1))).status).toBe(400);
    });

    it('durationMin 1440은 생성되고 1441은 400이다', async () => {
      const { app } = setup();
      const { token } = await signup(app);

      expect((await createTask(app, token, { ...TASK_INPUT, durationMin: TASK_DURATION_MAX_MIN })).status).toBe(200);
      expect((await createTask(app, token, { ...TASK_INPUT, durationMin: TASK_DURATION_MAX_MIN + 1 })).status).toBe(400);
    });

    it('조회 기간 62일은 200이고 63일·역순은 400이다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const get = (input: TaskRangeRequest) => app.request(rangePath(input), { headers: authHeader(token) });

      expect((await get({ from: '2026-01-01', to: '2026-03-04' })).status).toBe(200);
      expect((await get({ from: '2026-01-01', to: '2026-03-05' })).status).toBe(400);
      expect((await get({ from: '2026-01-02', to: '2026-01-01' })).status).toBe(400);
    });

    it('동기화 커서 MAX_SAFE_INTEGER는 200이고 그 다음 값은 400이다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const get = (cursor: number) =>
        app.request(`${trpcPath('task.changes')}?input=${encodeURIComponent(JSON.stringify({ cursor }))}`, {
          headers: authHeader(token),
        });

      expect((await get(SYNC_CURSOR_MAX)).status).toBe(200);
      expect((await get(SYNC_CURSOR_MAX + 1)).status).toBe(400);
    });
  });

  const STORES = [
    { store: '메모리 저장소', open: async (logger: Logger) => setup({}, { logger }).app },
    { store: 'PostgreSQL', open: async (logger: Logger) => (await setupSql({}, { logger })).app },
  ];

  async function openSignedIn(open: (logger: Logger) => Promise<TestApp>) {
    const { lines, logger } = recordingLogger();
    const errors = () => lines.filter(({ level }) => level === 'error');
    const app = await open(logger);
    const { token } = await signup(app);
    const query = (procedure: string, input: object) =>
      app.request(`${trpcPath(procedure)}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers: authHeader(token) });
    const mutate = (procedure: string, input: object) =>
      app.request(trpcPath(procedure), postJson({ input, headers: authHeader(token) }));
    return { errors, query, mutate };
  }

  describe.each(STORES)('요청에 실리는 id (T245) — $store', ({ open }) => {
    const UNKNOWN_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';

    it('형식이 틀리면 모든 자리에서 입력을 싣지 않은 400이고 내부 오류를 남기지 않는다', async () => {
      const { errors, query, mutate } = await openSignedIn(open);
      const id = 'secret-input';
      const responses = {
        'snapshot 태스크': await query('task.snapshot', { kind: 'task', id }),
        'snapshot 프로젝트': await query('task.snapshot', { kind: 'project', projectId: id }),
        byId: await query('task.byId', { id }),
        project: await query('task.project', { projectId: id }),
        'create id': await mutate('task.create', { ...TASK_INPUT, id }),
        'create projectId': await mutate('task.create', { ...TASK_INPUT, projectId: id }),
        'createProject id': await mutate('task.createProject', { id, name: 'p', color: 'blue' }),
        'update id': await mutate('task.update', { id, patch: { status: 'done' } }),
        'update projectId': await mutate('task.update', { id: UNKNOWN_ID, patch: { projectId: id } }),
        delete: await mutate('task.delete', { id }),
      };

      for (const [name, res] of Object.entries(responses)) {
        const body = await res.text();
        expect({ name, status: res.status, echoed: body.includes(id) }).toEqual({ name, status: 400, echoed: false });
        expect(body).toContain('id는 UUID 형식이어야 합니다');
      }
      expect(errors()).toEqual([]);
    });

    it('형식이 맞고 없는 id는 404이고, 스냅샷은 빈 목록이다', async () => {
      const { errors, query, mutate } = await openSignedIn(open);
      const id = UNKNOWN_ID;
      const statuses = {
        byId: (await query('task.byId', { id })).status,
        project: (await query('task.project', { projectId: id })).status,
        create: (await mutate('task.create', { ...TASK_INPUT, projectId: id })).status,
        update: (await mutate('task.update', { id, patch: { status: 'done' } })).status,
        delete: (await mutate('task.delete', { id })).status,
      };
      expect(statuses).toEqual({ byId: 404, project: 404, create: 404, update: 404, delete: 404 });

      const snapshot = await query('task.snapshot', { kind: 'task', id });
      expect(await unwrapTrpcData({ res: snapshot, schema: taskRangeResponseSchema })).toMatchObject({ tasks: [], projects: [] });
      expect(errors()).toEqual([]);
    });

    it('지운 태스크를 만들었던 생성 요청이 다시 오면 404 TASK_NOT_FOUND다', async () => {
      const { errors, query, mutate } = await openSignedIn(open);
      const input = { ...TASK_INPUT, id: UNKNOWN_ID };
      expect((await mutate('task.create', input)).status).toBe(200);
      expect((await mutate('task.create', input)).status).toBe(200);
      expect((await mutate('task.delete', { id: UNKNOWN_ID })).status).toBe(200);
      const again = await mutate('task.create', input);
      expect(again.status).toBe(404);
      expect(await again.json()).toMatchObject({ error: { data: { appCode: 'TASK_NOT_FOUND' } } });
      const delta = await unwrapTrpcData({ res: await query('task.changes', { cursor: 0 }), schema: syncChangesResponseSchema });
      expect(delta).toMatchObject({ tasks: [{ id: UNKNOWN_ID, deleted: true, version: 2 }], cursor: 2 });
      expect(errors()).toEqual([]);
    });

    it('내 태스크는 다시 지워도 200이고, 남의 태스크는 살아 있든 지워졌든 없는 id와 답이 같다 (T317)', async () => {
      const { lines, logger } = recordingLogger();
      const app = await open(logger);
      const mine = await signup(app);
      const other = await signupOther(app);
      const remove = async (token: string, id: string) => {
        const res = await app.request(trpcPath('task.delete'), postJson({ input: { id }, headers: authHeader(token) }));
        return { status: res.status, body: await res.json() };
      };
      const deleted = { status: 200, body: { result: { data: { id: UNKNOWN_ID } } } };
      const unknown = await remove(other.token, crypto.randomUUID());
      expect(unknown).toMatchObject({ status: 404, body: { error: { data: { appCode: 'TASK_NOT_FOUND' } } } });
      await createTask(app, mine.token, { ...TASK_INPUT, id: UNKNOWN_ID });

      expect(await remove(other.token, UNKNOWN_ID)).toEqual(unknown);
      expect(await remove(mine.token, UNKNOWN_ID)).toEqual(deleted);
      expect(await remove(mine.token, UNKNOWN_ID)).toEqual(deleted);
      expect(await remove(other.token, UNKNOWN_ID)).toEqual(unknown);
      expect(lines.filter(({ level }) => level === 'error')).toEqual([]);
    });

    it('대문자로 만들어도 응답, 델타, 조회의 id가 모두 소문자 하나다', async () => {
      const { query, mutate } = await openSignedIn(open);
      const projectId = UNKNOWN_ID;
      const taskId = 'a0b1c2d3-e4f5-4a6b-8c7d-9e0f1a2b3c4d';

      const { project } = await unwrapTrpcData({
        res: await mutate('task.createProject', { id: projectId.toUpperCase(), name: 'p', color: 'blue' }),
        schema: createProjectResponseSchema,
      });
      const { task } = await unwrapTrpcData({
        res: await mutate('task.create', {
          ...TASK_INPUT,
          id: taskId.toUpperCase(),
          projectId: projectId.toUpperCase(),
        }),
        schema: v.object({ task: taskSchema }),
      });
      expect(project.id).toBe(projectId);
      expect(task).toMatchObject({ id: taskId, projectId });

      const delta = await unwrapTrpcData({
        res: await query('task.changes', { cursor: 0 }),
        schema: syncChangesResponseSchema,
      });
      expect(delta.projects.map(({ id }) => id)).toEqual([projectId]);
      expect(delta.tasks.map(({ id }) => id)).toEqual([taskId]);

      const found = await query('task.byId', { id: taskId.toUpperCase() });
      expect(await unwrapTrpcData({ res: found, schema: v.object({ task: taskSchema }) })).toEqual({ task });
    });
  });

  describe.each(STORES)('저장하거나 찾는 글자 (T247) — $store', ({ open }) => {
    const errorMessageSchema = v.object({ error: v.object({ message: v.string() }) });
    const createdTaskSchema = v.object({ task: taskSchema });

    it.each([
      { place: '글자 사이', text: 'secret\u0000input' },
      { place: '한 글자뿐', text: '\u0000' },
      { place: '앞뒤 공백 사이', text: ' \u0000 ' },
      { place: '상한을 넘긴 글자 뒤', text: `${'x'.repeat(300)}\u0000` },
    ])('U+0000이 있으면($place) 모든 자리에서 입력을 싣지 않은 400이고 내부 오류를 남기지 않는다', async ({ text }) => {
      const { errors, mutate } = await openSignedIn(open);
      const { task } = await unwrapTrpcData({ res: await mutate('task.create', TASK_INPUT), schema: createdTaskSchema });
      const responses = {
        'task.create title': await mutate('task.create', { ...TASK_INPUT, title: text }),
        'task.update title': await mutate('task.update', { id: task.id, patch: { title: text } }),
        'task.createProject name': await mutate('task.createProject', { name: text, color: 'blue' }),
        'auth.signup email': await mutate('auth.signup', { ...SIGNUP_BODY, email: text }),
        'auth.signup name': await mutate('auth.signup', { ...SIGNUP_BODY, email: 'other@tooday.app', name: text }),
        'auth.login email': await mutate('auth.login', { email: text, password: SIGNUP_BODY.password }),
      };

      const echoed = JSON.stringify(text).slice(1, -1);
      const results = [];
      for (const [name, res] of Object.entries(responses)) {
        const body = await res.text();
        const { message } = v.parse(errorMessageSchema, JSON.parse(body)).error;
        results.push({ name, status: res.status, message, echoed: body.includes(echoed) });
      }
      const rejected = { status: 400, message: '저장할 수 없는 글자(U+0000)가 들어 있습니다', echoed: false };
      expect({ results, errors: errors() }).toEqual({
        results: Object.keys(responses).map((name) => ({ name, ...rejected })),
        errors: [],
      });
    });

    it('줄바꿈, 탭, 다른 제어 문자, 이모지, 글자 그대로의 \\u0000은 저장되고 같은 값으로 돌아온다', async () => {
      const { errors, query, mutate } = await openSignedIn(open);
      const text = '줄\n바꿈\t탭 \u0001 😀 \\u0000';

      await mutate('task.createProject', { name: text, color: 'blue' });
      await mutate('task.create', { ...TASK_INPUT, title: text });
      const { task } = await unwrapTrpcData({ res: await mutate('task.create', TASK_INPUT), schema: createdTaskSchema });
      await mutate('task.update', { id: task.id, patch: { title: text } });

      const delta = await unwrapTrpcData({ res: await query('task.changes', { cursor: 0 }), schema: syncChangesResponseSchema });
      expect(delta.projects.map(({ name }) => name)).toEqual([text]);
      expect(delta.tasks.map(({ title }) => title)).toEqual([text, text]);

      const other = { ...SIGNUP_BODY, email: 'other@tooday.app', name: text };
      expect((await mutate('auth.signup', other)).status).toBe(200);
      const login = await mutate('auth.login', { email: other.email, password: other.password });
      expect((await unwrapTrpcData({ res: login, schema: authResponseSchema })).user.name).toBe(text);
      expect((await mutate('auth.login', { email: text, password: other.password })).status).toBe(401);
      expect(errors()).toEqual([]);
    });

    it('비밀번호는 해시로만 저장하므로 U+0000을 받고 그 뒤까지 구분한다', async () => {
      const { errors, mutate } = await openSignedIn(open);
      const email = 'other@tooday.app';
      const login = async (password: string) => (await mutate('auth.login', { email, password })).status;

      expect((await mutate('auth.signup', { ...SIGNUP_BODY, email, password: 'tooday-pass\u0000one' })).status).toBe(200);
      expect(await login('tooday-pass\u0000one')).toBe(200);
      expect(await login('tooday-pass\u0000two')).toBe(401);
      expect(await login('tooday-pass')).toBe(401);
      expect(errors()).toEqual([]);
    });
  });

  describe('사용자별 쿼터 (T051 C) — 초과 생성은 422 QUOTA_EXCEEDED', () => {
    it('태스크: 쿼터까지는 생성되고 그다음은 422, 삭제하면 다시 생성된다', async () => {
      const { app } = setup({ quotas: { tasksPerUser: 3, projectsPerUser: 200 } });
      const { token } = await signup(app);

      const created = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await createTask(app, token, TASK_INPUT);
        expect(res.status).toBe(200);
        created.push((await unwrapTrpcData({ res, schema: v.object({ task: taskSchema }) })).task);
      }
      const over = await createTask(app, token, TASK_INPUT);
      expect(over.status).toBe(422);
      expect(await over.json()).toMatchObject({ error: { data: { code: 'UNPROCESSABLE_CONTENT', httpStatus: 422 } } });

      const removed = await app.request(
        trpcPath('task.delete'),
        postJson({ input: { id: created[0]?.id }, headers: authHeader(token) }),
      );
      expect(removed.status).toBe(200);
      expect((await createTask(app, token, TASK_INPUT)).status).toBe(200);
    });

    it('프로젝트: 쿼터까지는 생성되고 그다음은 422', async () => {
      const { app } = setup({ quotas: { tasksPerUser: 10_000, projectsPerUser: 2 } });
      const { token } = await signup(app);
      const create = () =>
        app.request(
          trpcPath('task.createProject'),
          postJson({ input: { name: 'p', color: 'blue' }, headers: authHeader(token) }),
        );

      expect((await create()).status).toBe(200);
      expect((await create()).status).toBe(200);
      expect((await create()).status).toBe(422);
    });

    it('쿼터는 사용자별이다 — 다른 사용자는 영향받지 않는다', async () => {
      const { app } = setup({ quotas: { tasksPerUser: 1, projectsPerUser: 200 } });
      const { token } = await signup(app);
      expect((await createTask(app, token, TASK_INPUT)).status).toBe(200);
      expect((await createTask(app, token, TASK_INPUT)).status).toBe(422);

      const other = await signupOther(app);
      expect((await createTask(app, other.token, TASK_INPUT)).status).toBe(200);
    });
  });

  it('다른 유저의 데이터는 보이지 않고, 수정은 404를 반환한다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const createRes = await createTask(app, token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });

    const other = await signupOther(app);
    const { data } = await fetchRange(app, other.token);
    expect(data).toEqual({ tasks: [], projects: [], cursor: 0 });

    const res = await updateTask(app, other.token, { id: task.id, patch: { status: 'done' } });
    expect(res.status).toBe(404);
  });

  it('다른 유저의 프로젝트로는 태스크를 만들 수 없다 (404)', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    const other = await signupOther(app);
    const res = await createTask(app, other.token, { ...TASK_INPUT, projectId: project.id });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { data: { appCode: 'PROJECT_NOT_FOUND' } } });
  });

  it('다른 유저의 프로젝트로는 태스크를 옮길 수 없다 (404)', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    const other = await signupOther(app);
    const createRes = await createTask(app, other.token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });
    const res = await updateTask(app, other.token, { id: task.id, patch: { projectId: project.id } });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { data: { appCode: 'PROJECT_NOT_FOUND' } } });
  });

  it('다른 유저의 프로젝트 상세는 조회할 수 없다 (404)', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    const other = await signupOther(app);
    const res = await app.request(
      `${trpcPath('task.project')}?input=${encodeURIComponent(JSON.stringify({ projectId: project.id }))}`,
      { headers: authHeader(other.token) },
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { data: { appCode: 'PROJECT_NOT_FOUND' } } });
  });

  describe('델타 동기화', () => {
    async function fetchChanges(app: TestApp, token: string, cursor: number, limit?: number) {
      const res = await app.request(
        `${trpcPath('task.changes')}?input=${encodeURIComponent(JSON.stringify({ cursor, limit }))}`,
        {
          headers: authHeader(token),
        },
      );
      return unwrapTrpcData({ res, schema: syncChangesResponseSchema });
    }

    it('쓰기마다 커서가 전진하고, 커서 이후의 변경만 내려온다', async () => {
      const { app } = setup();
      const { token } = await signup(app);

      const project = await createProject(app, token); // seq 1
      const createRes = await createTask(app, token, { ...TASK_INPUT, projectId: project.id }); // seq 2
      const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });

      const { data: range } = await fetchRange(app, token);
      expect(range.cursor).toBe(2);

      // 커서 시점 이후 변경이 없으면 빈 델타
      const empty = await fetchChanges(app, token, range.cursor);
      expect(empty).toEqual({ tasks: [], projects: [], cursor: range.cursor, hasMore: false });

      // 다른 기기의 수정 → 그 변경 하나만 내려온다
      await updateTask(app, token, { id: task.id, patch: { status: 'done' } }); // seq 3
      const delta = await fetchChanges(app, token, range.cursor);
      expect(delta.cursor).toBe(3);
      expect(delta.projects).toEqual([]);
      expect(delta.tasks).toEqual([{ ...task, status: 'done', version: 2, syncSeq: 3, deleted: false }]);

      // 처음(커서 0)부터 당기면 전부 내려온다 — 새 기기 시나리오
      const full = await fetchChanges(app, token, 0);
      expect(full.tasks).toHaveLength(1);
      expect(full.projects).toEqual([{ ...project, syncSeq: 1, deleted: false }]);
    });

    it('프로젝트 생성 응답은 그 프로젝트가 델타에 실린 seq를 주고 재시도도 같은 seq를 준다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const id = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';
      const create = async () => {
        const res = await app.request(
          trpcPath('task.createProject'),
          postJson({ input: { id, name: 'TooDay 앱', color: 'blue' }, headers: authHeader(token) }),
        );
        return unwrapTrpcData({ res, schema: createProjectResponseSchema });
      };

      await createTask(app, token, TASK_INPUT);
      const created = await create();
      await createTask(app, token, TASK_INPUT);
      expect(created).toEqual({ project: { id, name: 'TooDay 앱', color: 'blue' }, syncSeq: 2 });
      expect(await create()).toEqual(created);
      expect((await fetchChanges(app, token, 0)).projects).toEqual([
        { id, name: 'TooDay 앱', color: 'blue', syncSeq: 2, deleted: false },
      ]);
    });

    it('limit을 주면 그만큼만 내려오고 이어받을 커서와 hasMore를 준다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const project = await createProject(app, token);
      await createTask(app, token, TASK_INPUT);

      const first = await fetchChanges(app, token, 0, 1);
      expect(first).toEqual({ tasks: [], projects: [{ ...project, syncSeq: 1, deleted: false }], cursor: 1, hasMore: true });

      const rest = await fetchChanges(app, token, first.cursor, 1);
      expect(rest.tasks).toHaveLength(1);
      expect(rest.projects).toEqual([]);
      expect(rest.cursor).toBe(2);
      expect(rest.hasMore).toBe(false);
    });

    it('유저별로 격리된다 — 남의 변경은 델타에 실리지 않는다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      await createTask(app, token, TASK_INPUT);

      const other = await signupOther(app);
      const delta = await fetchChanges(app, other.token, 0);
      expect(delta).toEqual({ tasks: [], projects: [], cursor: 0, hasMore: false });
    });

    it('SSE 신호 채널 — 인증 필수, 쓰기가 일어나면 구독자에게 신호가 간다', async () => {
      const { app, sync } = setup();
      const unauthorized = await app.request(SYNC_EVENTS_PATH);
      expect(unauthorized.status).toBe(401);

      const { token, user } = await signup(app);
      const res = await app.request(SYNC_EVENTS_PATH, { headers: authHeader(token) });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      await res.body?.cancel();

      let signals = 0;
      const unsubscribe = sync.subscribe(user.id, () => {
        signals += 1;
      });
      await createTask(app, token, TASK_INPUT);
      expect(signals).toBe(1);
      unsubscribe();
    });

    it('다시 보낸 삭제도 신호를 보낸다. 앞선 삭제가 신호를 보내기 전에 끊겼을 수 있다 (T317)', async () => {
      const { app, sync } = setup();
      const mine = await signup(app);
      const other = await signupOther(app);
      const id = crypto.randomUUID();
      await createTask(app, mine.token, { ...TASK_INPUT, id });
      const signaled: string[] = [];
      sync.subscribe(mine.user.id, () => signaled.push('mine'));
      sync.subscribe(other.user.id, () => signaled.push('other'));
      const remove = async (token: string) => {
        const res = await app.request(trpcPath('task.delete'), postJson({ input: { id }, headers: authHeader(token) }));
        return res.status;
      };

      expect(await remove(mine.token)).toBe(200);
      expect(await remove(mine.token)).toBe(200);
      expect(await remove(other.token)).toBe(404);
      expect(signaled).toEqual(['mine', 'mine']);
    });

    it('SSE 접속 직후 신호에 연결마다 무작위로 고른 재접속 대기(retry)를 싣는다', async () => {
      const { app } = setup({ sseMaxLifetimeMs: 30 });
      const { token } = await signup(app);
      const random = spyOn(Math, 'random');
      const firstEvent = async (value: number) => {
        random.mockReturnValue(value);
        const res = await app.request(SYNC_EVENTS_PATH, { headers: authHeader(token) });
        return (await res.text()).split('\n\n')[0];
      };
      try {
        expect(await firstEvent(0)).toBe('event: change\ndata: \nretry: 1000');
        expect(await firstEvent(0.1234)).toBe('event: change\ndata: \nretry: 1493');
        expect(await firstEvent(0.9999)).toBe('event: change\ndata: \nretry: 4999');
      } finally {
        random.mockRestore();
      }
    });

    async function pingOrCloseAfterRevision(app: TestApp, token: string, revise: () => unknown) {
      jest.useFakeTimers();
      try {
        const res = await app.request(SYNC_EVENTS_PATH, { headers: authHeader(token) });
        const reader = res.body?.getReader();
        if (!reader) throw new Error('SSE 본문이 없다');
        const decoder = new TextDecoder();
        let text = decoder.decode((await reader.read()).value);
        expect(text).toStartWith('event: change');
        for (let turn = 0; turn < 100 && jest.getTimerCount() === 0; turn += 1) await Promise.resolve();
        expect(jest.getTimerCount()).toBe(1);
        await revise();
        jest.advanceTimersByTime(25_000);
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          text += decoder.decode(chunk.value, { stream: true });
          if (text.includes('event: ping')) {
            await reader.cancel();
            return 'ping';
          }
        }
        return 'closed';
      } finally {
        jest.useRealTimers();
      }
    }

    it('열린 SSE는 세션이 살아 있으면 핑을 보낸다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      expect(await pingOrCloseAfterRevision(app, token, async () => {})).toBe('ping');
    });

    it('열린 SSE는 핑 차례에 세션을 다시 확인해, 그 세션이 로그아웃했으면 핑 대신 닫는다', async () => {
      const { app } = setup();
      const { token, refreshToken } = await signup(app);
      const logout = () => app.request(trpcPath('auth.logout'), postJson({ input: { refreshToken } }));
      expect(await pingOrCloseAfterRevision(app, token, logout)).toBe('closed');
    });

    it('열린 SSE는 핑 차례에 sessions_valid_after도 다시 확인해, 그보다 먼저 발급된 액세스의 스트림을 닫는다', async () => {
      const { app, users } = setup();
      const { token, user } = await signup(app);
      const cutOff = () =>
        users.setSessionsValidAfter({
          userId: user.id,
          validAfterSeconds: Math.floor(Date.now() / 1000) + 1,
          event: 'auth_logout_all',
          requestId: null,
        });
      expect(await pingOrCloseAfterRevision(app, token, cutOff)).toBe('closed');
    });

    it('SSE 연결마다 최대 수명을 최대 10%까지 무작위로 줄여 닫는다', async () => {
      const { app } = setup({ sseMaxLifetimeMs: 200 });
      const { token } = await signup(app);
      const random = spyOn(Math, 'random');
      const pingedAfter = async (value: number, elapsedMs: number) => {
        random.mockReturnValue(value);
        const openedAt = Date.now();
        setSystemTime(openedAt);
        const res = await app.request(SYNC_EVENTS_PATH, { headers: authHeader(token) });
        setSystemTime(openedAt + elapsedMs);
        const reader = res.body?.getReader();
        if (!reader) throw new Error('SSE 본문이 없다');
        const decoder = new TextDecoder();
        let text = '';
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          text += decoder.decode(chunk.value, { stream: true });
          if (text.includes('event: ping')) {
            await reader.cancel();
            return true;
          }
        }
        return false;
      };
      try {
        expect(await pingedAfter(0, 190)).toBe(true);
        expect(await pingedAfter(0.9999, 179)).toBe(true);
        expect(await pingedAfter(0.9999, 190)).toBe(false);
      } finally {
        setSystemTime();
        random.mockRestore();
      }
    });
  });
  describe('task.insights — 인사이트 탭 (T050)', () => {
    const TODAY = '2026-07-29';

    function insightsPath(input: unknown): string {
      return `${trpcPath('task.insights')}?input=${encodeURIComponent(JSON.stringify(input))}`;
    }

    async function fetchInsights(app: TestApp, token: string, input: unknown = { today: TODAY, days: 7 }) {
      const res = await app.request(insightsPath(input), { headers: authHeader(token) });
      return { res, data: await unwrapTrpcData({ res, schema: taskInsightsResponseSchema }) };
    }

    async function createAndGet(app: TestApp, token: string, input: Record<string, unknown>) {
      const res = await createTask(app, token, { ...TASK_INPUT, ...input });
      const { task } = await unwrapTrpcData({ res, schema: v.object({ task: taskSchema }) });
      return task;
    }

    it('인증 없이는 401을 반환한다', async () => {
      const { app } = setup();
      const res = await app.request(insightsPath({ today: TODAY, days: 7 }));
      expect(res.status).toBe(401);
    });

    it('7·28 외의 기간이나 잘못된 날짜는 400을 반환한다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      expect((await app.request(insightsPath({ today: TODAY, days: 30 }), { headers: authHeader(token) })).status).toBe(400);
      expect((await app.request(insightsPath({ today: '2026/07/29', days: 7 }), { headers: authHeader(token) })).status).toBe(
        400,
      );
    });

    it('새 유저는 빈 지표 + 표본 부족이며, 프라이빗 no-store로 내려간다', async () => {
      const { app } = setup();
      const { token } = await signup(app);

      const { res, data } = await fetchInsights(app, token, { today: TODAY, days: 28 });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
      expect(data.period).toEqual({ from: '2026-07-01', to: '2026-07-28', days: 28 });
      expect(data.insufficient).toBe(true);
      expect(data.daily).toHaveLength(28);
      expect(data.insights).toEqual([]);
      expect(data.overdue).toEqual({ count: 0, tasks: [] });
    });

    it('오늘·삭제·타 유저 태스크는 지표에서 빠지고, 밀린 일은 기간 무관 미완료만 담긴다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const project = await createProject(app, token);

      const done = await createAndGet(app, token, { title: '완료', date: '2026-07-23', projectId: project.id });
      await updateTask(app, token, { id: done.id, patch: { status: 'done' } });
      const late = await createAndGet(app, token, { title: '창 안 미완료', date: '2026-07-24' });
      const old = await createAndGet(app, token, { title: '오래된 미완료', date: '2026-05-01' });
      await createAndGet(app, token, { title: '오늘', date: TODAY });
      const removed = await createAndGet(app, token, { title: '삭제', date: '2026-07-25' });
      await app.request(trpcPath('task.delete'), postJson({ input: { id: removed.id }, headers: authHeader(token) }));
      const prev = await createAndGet(app, token, { title: '직전 기간', date: '2026-07-20' });

      const other = await signupOther(app);
      await createTask(app, other.token, { ...TASK_INPUT, title: '남의 것', date: '2026-07-24' });

      const { data } = await fetchInsights(app, token);
      expect(data.summary).toMatchObject({ plannedCount: 2, doneCount: 1, completionRate: 0.5, completionRateDelta: null });
      expect(data.byProject).toEqual([
        { projectId: project.id, name: project.name, color: project.color, plannedCount: 1, doneCount: 1, completionRate: 1 },
        { projectId: null, name: null, color: null, plannedCount: 1, doneCount: 0, completionRate: 0 },
      ]);
      expect(data.overdue.count).toBe(3);
      expect(data.overdue.tasks.map((task) => task.id)).toEqual([old.id, prev.id, late.id]);
      expect(data.insights).toEqual([{ kind: 'overdue', severity: 'warning', params: { count: 3 } }]);

      // 남의 인사이트에는 내 데이터가 섞이지 않는다
      const { data: otherData } = await fetchInsights(app, other.token);
      expect(otherData.summary.plannedCount).toBe(1);
      expect(otherData.overdue.count).toBe(1);
    });

    it('직전 기간 태스크로 completionRateDelta를 계산한다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      // 직전 7일(07-15~07-21) 5개 전부 미완료, 이번 7일(07-22~07-28) 1개 완료
      for (const date of ['2026-07-15', '2026-07-16', '2026-07-17', '2026-07-18', '2026-07-19']) {
        await createTask(app, token, { ...TASK_INPUT, date });
      }
      const current = await createAndGet(app, token, { date: '2026-07-22' });
      await updateTask(app, token, { id: current.id, patch: { status: 'done' } });

      const { data } = await fetchInsights(app, token);
      expect(data.summary.completionRateDelta).toBe(100);
    });
  });
});

describe('auth.refresh', () => {
  it('리프레시 쿠키를 회전한다 — 새 토큰 쌍을 주고, 옛 리프레시는 무효화된다', async () => {
    const { app, config } = setup();
    const { refreshToken } = await signup(app);

    const res = await app.request(
      trpcPath('auth.refresh'),
      postJson({
        input: {},
        headers: { ...NATIVE_CLIENT_HEADERS, Cookie: refreshCookieHeader({ config, token: refreshToken }) },
      }),
    );
    expect(res.status).toBe(200);
    const { accessToken, refreshToken: rotated } = await unwrapTrpcData({ res, schema: nativeRefreshResponseSchema });
    expect(rotated).not.toBe(refreshToken); // 리프레시는 회전됨
    // (액세스 JWT는 같은 초에 서명되면 byte-identical일 수 있으므로 값 비교하지 않는다)

    // 새 액세스로 인증된다
    const me = await app.request(trpcPath('auth.getCurrentUser'), { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(me.status).toBe(200);

    // 옛 리프레시 재사용 = 탈취 신호 → 401 + 계보 전체 무효화(재사용 탐지)
    const reused = await app.request(
      trpcPath('auth.refresh'),
      postJson({ input: {}, headers: { Cookie: refreshCookieHeader({ config, token: refreshToken }) } }),
    );
    expect(reused.status).toBe(401);
    for (const removal of serializeAuthCookieRemovals(config)) {
      expect(reused.headers.getSetCookie()).toContain(removal);
    }

    // 재사용 탐지로 방금 회전된 새 리프레시(rotated)까지 함께 죽는다
    const afterReuse = await app.request(
      trpcPath('auth.refresh'),
      postJson({ input: {}, headers: { Cookie: refreshCookieHeader({ config, token: rotated }) } }),
    );
    expect(afterReuse.status).toBe(401);
  });

  it('무효화 시각을 읽다 DB가 실패하면 500이고 쿠키를 지우지 않으며, 같은 쿠키로 다시 갱신된다', async () => {
    const { app, config, users } = setup();
    const { refreshToken } = await signup(app);
    const refresh = () =>
      app.request(
        trpcPath('auth.refresh'),
        postJson({ input: {}, headers: { Cookie: refreshCookieHeader({ config, token: refreshToken }) } }),
      );
    const cutoff = spyOn(users, 'getSessionCutoff').mockRejectedValueOnce(new Error('DB에 닿지 않는다'));
    try {
      const failed = await refresh();
      expect(failed.status).toBe(500);
      expect(failed.headers.getSetCookie()).toEqual([]);
    } finally {
      cutoff.mockRestore();
    }
    expect((await refresh()).status).toBe(200);
  });

  it('리프레시 토큰이 없으면 401을 반환한다', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('auth.refresh'), postJson({ input: {} }));
    expect(res.status).toBe(401);
  });

  it('답을 잃은 갱신을 같은 갱신 키로 다시 보내면 같은 새 토큰으로 이어지고, 다른 키면 401이다', async () => {
    const { app, config } = setup();
    const { refreshToken } = await signup(app);
    const refreshKey = 'k'.repeat(43);
    const refresh = (key: string) =>
      app.request(
        trpcPath('auth.refresh'),
        postJson({ input: { refreshKey: key }, headers: { Cookie: refreshCookieHeader({ config, token: refreshToken }) } }),
      );
    const refreshCookie = (res: Response) =>
      res.headers.getSetCookie().find((cookie) => cookie.startsWith(`${config.refreshCookieName}=`));

    const lost = await refresh(refreshKey);
    const retried = await refresh(refreshKey);
    expect(retried.status).toBe(200);
    expect(refreshCookie(retried)).toBe(refreshCookie(lost));
    expect((await refresh('o'.repeat(43))).status).toBe(401);
  });

  describe('다른 갱신이 먼저 바꾼 토큰 (T327)', () => {
    async function refreshedByAnother({ graceMs }: { graceMs: number }) {
      const { app, config } = setup({ refreshReuseGraceMs: graceMs });
      const { refreshToken } = await signup(app);
      const refresh = (input: { refreshToken?: string; refreshKey?: string }, headers: Record<string, string>) =>
        app.request(trpcPath('auth.refresh'), postJson({ input, headers }));
      const Cookie = refreshCookieHeader({ config, token: refreshToken });
      const first = await refresh({ refreshToken, refreshKey: 'k'.repeat(43) }, NATIVE_CLIENT_HEADERS);
      const { refreshToken: rotated } = await unwrapTrpcData({ res: first, schema: nativeRefreshResponseSchema });
      return {
        app,
        config,
        rotated,
        refreshRotated: () => refresh({ refreshToken: rotated }, NATIVE_CLIENT_HEADERS),
        refreshInBrowser: () => refresh({ refreshKey: 'o'.repeat(43) }, { Cookie }),
        refreshInBrowserWithoutKey: () => refresh({}, { Cookie }),
        refreshInNative: () => refresh({ refreshToken, refreshKey: 'o'.repeat(43) }, NATIVE_CLIENT_HEADERS),
      };
    }

    it.each(['refreshInBrowser', 'refreshInBrowserWithoutKey', 'refreshInNative'] as const)(
      '유예 안이면 409로 답하고 쿠키를 지우지 않으며, 먼저 바꾼 쪽은 이어 쓴다: %s',
      async (refreshAgain) => {
        const { refreshRotated, ...clients } = await refreshedByAnother({ graceMs: 60_000 });
        const refused = await clients[refreshAgain]();
        expect(refused.status).toBe(409);
        expect(refused.headers.getSetCookie()).toEqual([]);
        expect(await refused.json()).toMatchObject({
          error: { data: { appCode: DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED } },
        });
        expect((await refreshRotated()).status).toBe(200);
      },
    );

    it('유예 안이라도 세션이 끝났으면 401로 답하고 쿠키를 지운다', async () => {
      const { app, config, rotated, refreshInBrowser } = await refreshedByAnother({ graceMs: 60_000 });
      const input = { refreshToken: rotated };
      expect((await app.request(trpcPath('auth.logout'), postJson({ input, headers: NATIVE_CLIENT_HEADERS }))).status).toBe(200);
      const refused = await refreshInBrowser();
      expect(refused.status).toBe(401);
      expect(refused.headers.getSetCookie()).toEqual(serializeAuthCookieRemovals(config));
    });

    it('유예가 지나 같은 토큰이 다시 오면 전처럼 401로 답하고 세션을 끝낸다', async () => {
      const { config, refreshRotated, refreshInBrowser } = await refreshedByAnother({ graceMs: 300 });
      expect((await refreshInBrowser()).status).toBe(409);
      await Bun.sleep(350);
      const reused = await refreshInBrowser();
      expect(reused.status).toBe(401);
      expect(reused.headers.getSetCookie()).toEqual(serializeAuthCookieRemovals(config));
      expect((await refreshRotated()).status).toBe(401);
    });
  });

  it('저장소에 기록이 없는 토큰도 살아 있는 세션의 것이면 401로 답하고 쿠키를 지우며, 세션을 끝내고 한 번 알린다 (T329)', async () => {
    const { logger, lines } = recordingLogger();
    const { app, config } = setup({ refreshReuseGraceMs: 0 }, { logger });
    const { refreshToken } = await signup(app);
    const [sessionSecret = ''] = refreshToken.split('.');
    const unrecorded = `${sessionSecret}.${'0'.repeat(64)}`;
    const refresh = (token: string) =>
      app.request(trpcPath('auth.refresh'), postJson({ input: {}, headers: { Cookie: refreshCookieHeader({ config, token }) } }));

    const refused = await refresh(unrecorded);
    expect(refused.status).toBe(401);
    expect(refused.headers.getSetCookie()).toEqual(serializeAuthCookieRemovals(config));
    expect((await refresh(refreshToken)).status).toBe(401);
    expect((await refresh(unrecorded)).status).toBe(401);
    expect(lines.filter(({ message }) => message === 'auth_refresh_reuse_detected')).toHaveLength(1);
    for (const secret of [sessionSecret, unrecorded]) expect(JSON.stringify(lines)).not.toContain(secret);
  });

  it('본문으로 토큰을 보내는 네이티브도 같은 갱신 키로 다시 보내면 같은 새 토큰을 받는다', async () => {
    const { app } = setup();
    const { refreshToken } = await signup(app);
    const refresh = async () => {
      const input = { refreshToken, refreshKey: 'k'.repeat(43) };
      const res = await app.request(trpcPath('auth.refresh'), postJson({ input, headers: NATIVE_CLIENT_HEADERS }));
      return (await unwrapTrpcData({ res, schema: nativeRefreshResponseSchema })).refreshToken;
    };

    const lost = await refresh();
    expect(await refresh()).toBe(lost);
    expect(lost).not.toBe(refreshToken);
  });

  it.each([
    ['auth.logout', {}],
    ['auth.logoutAll', undefined],
    ['auth.changePassword', { currentPassword: SIGNUP_BODY.password, newPassword: 'another-pass-456' }],
    ['auth.deleteAccount', { password: SIGNUP_BODY.password }],
  ])('답을 잃은 뒤 %s로 세션이 끝났으면 같은 갱신 키로 다시 보내도 401이고 새 토큰이 나가지 않는다', async (procedure, input) => {
    const { app, config } = setup();
    const { token: accessToken, refreshToken } = await signup(app);
    const Cookie = refreshCookieHeader({ config, token: refreshToken });
    const refresh = () =>
      app.request(trpcPath('auth.refresh'), postJson({ input: { refreshKey: 'k'.repeat(43) }, headers: { Cookie } }));

    expect((await refresh()).status).toBe(200);
    const ended = await app.request(
      trpcPath(procedure),
      postJson({ input, headers: { Authorization: `Bearer ${accessToken}`, Cookie } }),
    );
    expect(ended.status).toBe(200);

    const retried = await refresh();
    expect(retried.status).toBe(401);
    expect(retried.headers.getSetCookie()).toEqual(serializeAuthCookieRemovals(config));
  });

  it('형식이 틀린 갱신 키는 400이고 토큰을 바꾸지 않는다', async () => {
    const { app, config } = setup();
    const { refreshToken } = await signup(app);
    const headers = { Cookie: refreshCookieHeader({ config, token: refreshToken }) };
    expect((await app.request(trpcPath('auth.refresh'), postJson({ input: { refreshKey: 'short' }, headers }))).status).toBe(400);
    expect((await app.request(trpcPath('auth.refresh'), postJson({ input: {}, headers }))).status).toBe(200);
  });

  it('body의 refreshToken도 받는다 (네이티브 브릿지)', async () => {
    const { app } = setup();
    const { refreshToken } = await signup(app);

    const res = await app.request(trpcPath('auth.refresh'), postJson({ input: { refreshToken } }));
    expect(res.status).toBe(200);
  });
});

describe('auth.logout', () => {
  it('리프레시를 폐기하고 쿠키를 삭제한다 — 회전 경로가 막힌다', async () => {
    const { app, config } = setup();
    const { token, refreshToken } = await signup(app);

    const logoutRes = await app.request(
      trpcPath('auth.logout'),
      postJson({
        input: {},
        headers: {
          Cookie: [accessCookieHeader({ config, token }), refreshCookieHeader({ config, token: refreshToken })].join('; '),
        },
      }),
    );
    expect(logoutRes.status).toBe(200);
    const removals = serializeAuthCookieRemovals(config);
    for (const removal of removals) {
      expect(logoutRes.headers.getSetCookie()).toContain(removal);
    }

    // 세션이 폐기되어 재발급(회전) 경로가 막힌다.
    const refreshRes = await app.request(
      trpcPath('auth.refresh'),
      postJson({ input: {}, headers: { Cookie: refreshCookieHeader({ config, token: refreshToken }) } }),
    );
    expect(refreshRes.status).toBe(401);

    // 즉시 무효화: 아직 만료 안 된 액세스 토큰도 세션 라이브니스 체크에서 곧바로 거부된다.
    const meRes = await app.request(trpcPath('auth.getCurrentUser'), { headers: { Authorization: `Bearer ${token}` } });
    expect(meRes.status).toBe(401);
  });

  it('재사용 탐지가 세션을 죽이면 그 세션의 액세스도 즉시 무효화된다', async () => {
    const { app, config } = setup();
    const { refreshToken } = await signup(app);

    // 1) 정상 회전 → 새 액세스/리프레시
    const rotate1 = await app.request(
      trpcPath('auth.refresh'),
      postJson({
        input: {},
        headers: { ...NATIVE_CLIENT_HEADERS, Cookie: refreshCookieHeader({ config, token: refreshToken }) },
      }),
    );
    const { accessToken } = await unwrapTrpcData({ res: rotate1, schema: nativeRefreshResponseSchema });
    const meOk = await app.request(trpcPath('auth.getCurrentUser'), { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(meOk.status).toBe(200);

    // 2) 옛 리프레시 재사용 = 탈취 신호 → 세션 전체 무효화
    await app.request(
      trpcPath('auth.refresh'),
      postJson({ input: {}, headers: { Cookie: refreshCookieHeader({ config, token: refreshToken }) } }),
    );

    // 3) 방금까지 멀쩡하던 액세스도 세션 라이브니스 체크로 즉시 401
    const meRes = await app.request(trpcPath('auth.getCurrentUser'), { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(meRes.status).toBe(401);
  });
});

// ── 계정 보호 (T051 D) ─────────────────────────────────────────────────
describe('계정 보호 (T051 D)', () => {
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function login(app: TestApp, password = SIGNUP_BODY.password) {
    return app.request(
      trpcPath('auth.login'),
      postJson({ input: { email: SIGNUP_BODY.email, password }, headers: NATIVE_CLIENT_HEADERS }),
    );
  }

  async function refreshWith(app: TestApp, config: BffConfig, token: string) {
    return app.request(
      trpcPath('auth.refresh'),
      postJson({ input: {}, headers: { Cookie: refreshCookieHeader({ config, token }) } }),
    );
  }

  async function me(app: TestApp, token: string) {
    return app.request(trpcPath('auth.getCurrentUser'), { headers: bearer(token) });
  }

  describe('auth.changePassword', () => {
    it('현재 비밀번호가 틀리면 403(INVALID_PASSWORD)이고 세션은 그대로다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const res = await app.request(
        trpcPath('auth.changePassword'),
        postJson({ input: { currentPassword: 'wrong-password', newPassword: 'new-password-1' }, headers: bearer(token) }),
      );
      expect(res.status).toBe(403);
      expect((await me(app, token)).status).toBe(200);
    });

    it('성공하면 모든 기존 세션(리프레시·액세스)이 401이 되고, 이 기기는 새 쿠키로 계속 쓴다', async () => {
      const { app, config } = setup();
      const deviceA = await signup(app);
      const loginB = await login(app);
      const deviceB = await unwrapTrpcData({ res: loginB, schema: nativeAuthResponseSchema });

      const res = await app.request(
        trpcPath('auth.changePassword'),
        postJson({
          input: { currentPassword: SIGNUP_BODY.password, newPassword: 'new-password-1' },
          headers: { ...bearer(deviceA.token), Cookie: refreshCookieHeader({ config, token: deviceA.refreshToken }) },
        }),
      );
      expect(res.status).toBe(200);
      const body = await unwrapTrpcData({ res, schema: changePasswordResponseSchema });
      expect(body).toEqual({ ok: true }); // 웹(쿠키)에는 본문 토큰 없음

      // 기존 리프레시는 두 기기 모두 401
      expect((await refreshWith(app, config, deviceA.refreshToken)).status).toBe(401);
      expect((await refreshWith(app, config, deviceB.refreshToken)).status).toBe(401);
      // 기존 액세스도 즉시 401 (세션 라이브니스)
      expect((await me(app, deviceA.token)).status).toBe(401);
      expect((await me(app, deviceB.accessToken)).status).toBe(401);

      // 이 기기는 새 쿠키를 받는다
      const cookies = res.headers.getSetCookie();
      const newAccess = cookies
        .find((cookie) => cookie.startsWith(`${config.accessCookieName}=`))
        ?.split(';')[0]
        ?.split('=')[1];
      expect(newAccess).toBeTruthy();
      expect((await me(app, newAccess ?? '')).status).toBe(200);

      // 옛 비밀번호는 거부, 새 비밀번호로 로그인
      expect((await login(app)).status).toBe(401);
      expect((await login(app, 'new-password-1')).status).toBe(200);
    });

    it('네이티브(X-Client: native)는 본문으로 새 토큰 쌍을 받는다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const res = await app.request(
        trpcPath('auth.changePassword'),
        postJson({
          input: { currentPassword: SIGNUP_BODY.password, newPassword: 'new-password-1' },
          headers: { ...bearer(token), 'X-Client': 'native' },
        }),
      );
      const body = await unwrapTrpcData({ res, schema: changePasswordResponseSchema });
      expect(body.tokens?.accessToken).toBeTruthy();
      expect((await me(app, body.tokens?.accessToken ?? '')).status).toBe(200);
    });

    it('비밀번호 상한: 새 비밀번호 7자·129자는 400, 현재 비밀번호 1025자는 400·1024자는 검증까지 감, 새 128자는 통과', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const change = (currentPassword: string, newPassword: string) =>
        app.request(
          trpcPath('auth.changePassword'),
          postJson({ input: { currentPassword, newPassword }, headers: bearer(token) }),
        );

      expect((await change(SIGNUP_BODY.password, 'a'.repeat(7))).status).toBe(400);
      expect((await change(SIGNUP_BODY.password, 'a'.repeat(129))).status).toBe(400);
      // 현재 비밀번호는 login과 같은 1024자 상한(스펙 v1.4) — 1024자는 스키마 통과 후 비밀번호 불일치 403
      expect((await change('a'.repeat(1025), 'a'.repeat(8))).status).toBe(400);
      expect((await change('a'.repeat(1024), 'a'.repeat(8))).status).toBe(403);
      expect((await change(SIGNUP_BODY.password, 'a'.repeat(128))).status).toBe(200);
    });

    it('재확인은 사용자당 5회/15분 — 6번째 시도는 맞는 비밀번호여도 429', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const change = (currentPassword: string) =>
        app.request(
          trpcPath('auth.changePassword'),
          postJson({ input: { currentPassword, newPassword: 'new-password-1' }, headers: bearer(token) }),
        );
      for (let i = 0; i < 5; i += 1) {
        expect((await change('wrong-password')).status).toBe(403);
      }
      const sixth = await change(SIGNUP_BODY.password);
      expect(sixth.status).toBe(429);
      const retryAfter = Number(sixth.headers.get('retry-after'));
      expect(retryAfter).toBeGreaterThan(0);
      // 계정 삭제도 같은 버킷 — 대입 우회 불가
      const del = await app.request(
        trpcPath('auth.deleteAccount'),
        postJson({ input: { password: SIGNUP_BODY.password }, headers: bearer(token) }),
      );
      expect(del.status).toBe(429);
      expect(Number(del.headers.get('retry-after'))).toBeGreaterThan(0);
    });

    it('인증 없이는 401', async () => {
      const { app } = setup();
      const res = await app.request(
        trpcPath('auth.changePassword'),
        postJson({ input: { currentPassword: 'x', newPassword: 'new-password-1' } }),
      );
      expect(res.status).toBe(401);
    });

    it('새 비밀번호가 현재와 같으면 422 PASSWORD_UNCHANGED 이고 세션은 유지된다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const res = await app.request(
        trpcPath('auth.changePassword'),
        postJson({ input: { currentPassword: SIGNUP_BODY.password, newPassword: SIGNUP_BODY.password }, headers: bearer(token) }),
      );
      expect(res.status).toBe(422);
      const json = (await res.json()) as { error?: { data?: { code?: string; appCode?: string } } };
      expect(json.error?.data?.code).toBe('UNPROCESSABLE_CONTENT');
      expect(json.error?.data?.appCode).toBe('PASSWORD_UNCHANGED');
      expect((await me(app, token)).status).toBe(200);
    });
  });

  describe('auth.logoutAll', () => {
    it('모든 기기의 리프레시·액세스가 401이 되고 쿠키가 지워진다', async () => {
      const { app, config } = setup();
      const deviceA = await signup(app);
      const deviceB = await unwrapTrpcData({ res: await login(app), schema: nativeAuthResponseSchema });

      const res = await app.request(trpcPath('auth.logoutAll'), postJson({ headers: bearer(deviceA.token) }));
      expect(res.status).toBe(200);
      for (const removal of serializeAuthCookieRemovals(config)) {
        expect(res.headers.getSetCookie()).toContain(removal);
      }
      expect((await refreshWith(app, config, deviceA.refreshToken)).status).toBe(401);
      expect((await refreshWith(app, config, deviceB.refreshToken)).status).toBe(401);
      expect((await me(app, deviceA.token)).status).toBe(401);
      expect((await me(app, deviceB.accessToken)).status).toBe(401);
      // 다시 로그인은 된다
      expect((await login(app)).status).toBe(200);
    });

    it('다른 사용자의 세션은 건드리지 않는다', async () => {
      const { app } = setup();
      const mine = await signup(app);
      const otherRes = await app.request(
        trpcPath('auth.signup'),
        postJson({
          input: { email: 'other@tooday.app', password: 'tooday-pass-123', name: '아더' },
          headers: NATIVE_CLIENT_HEADERS,
        }),
      );
      const other = await unwrapTrpcData({ res: otherRes, schema: nativeAuthResponseSchema });

      await app.request(trpcPath('auth.logoutAll'), postJson({ headers: bearer(mine.token) }));
      expect((await me(app, other.accessToken)).status).toBe(200);
    });
  });

  describe('auth.deleteAccount', () => {
    it('비밀번호가 틀리면 403이고 계정은 남는다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const res = await app.request(
        trpcPath('auth.deleteAccount'),
        postJson({ input: { password: 'wrong-password' }, headers: bearer(token) }),
      );
      expect(res.status).toBe(403);
      expect((await me(app, token)).status).toBe(200);
    });

    it('삭제 후 데이터 0건(SQL cascade), 기존 액세스 401, 같은 계정으로 로그인 불가', async () => {
      const { app, config, db } = await setupSql();
      const { token, user } = await signup(app);
      const project = await app.request(
        trpcPath('task.createProject'),
        postJson({ input: { name: '삭제될 프로젝트', color: 'blue' }, headers: bearer(token) }),
      );
      expect(project.status).toBe(200);
      const task = await app.request(
        trpcPath('task.create'),
        postJson({
          input: { title: '삭제될 태스크', projectId: null, date: '2026-07-04', startAt: '10:00', durationMin: 30 },
          headers: bearer(token),
        }),
      );
      expect(task.status).toBe(200);

      const res = await app.request(
        trpcPath('auth.deleteAccount'),
        postJson({ input: { password: SIGNUP_BODY.password }, headers: bearer(token) }),
      );
      expect(res.status).toBe(200);
      for (const removal of serializeAuthCookieRemovals(config)) {
        expect(res.headers.getSetCookie()).toContain(removal);
      }

      const count = async (table: 'users' | 'tasks' | 'projects' | 'refresh_tokens' | 'sync_counters') => {
        const column = table === 'users' ? 'id' : 'user_id';
        const row = await db
          .selectFrom(table)
          .select((eb) => eb.fn.countAll().as('n'))
          .where(column, '=', user.id)
          .executeTakeFirstOrThrow();
        return Number(row.n);
      };
      for (const table of ['users', 'tasks', 'projects', 'refresh_tokens', 'sync_counters'] as const) {
        expect(await count(table)).toBe(0);
      }
      expect((await me(app, token)).status).toBe(401);
      const relogin = await app.request(
        trpcPath('auth.login'),
        postJson({ input: { email: SIGNUP_BODY.email, password: SIGNUP_BODY.password } }),
      );
      expect(relogin.status).toBe(401);
    });
  });

  describe('sessions_valid_after (T051 D v1.7)', () => {
    it('비밀번호 변경 직후 같은 초에 발급한 새 토큰 쌍은 통과한다', async () => {
      const { app } = setup();
      const { token } = await signup(app);
      const res = await app.request(
        trpcPath('auth.changePassword'),
        postJson({
          input: { currentPassword: SIGNUP_BODY.password, newPassword: 'brand-new-password-9' },
          headers: { ...bearer(token), 'X-Client': 'native' },
        }),
      );
      expect(res.status).toBe(200);
      const body = await unwrapTrpcData({ res, schema: changePasswordResponseSchema });
      expect((await me(app, body.tokens?.accessToken ?? '')).status).toBe(200);
    });
  });

  describe.skipIf(!redisTestUrl)('인덱스에 없는 Redis 세션도 컷오프로 끊긴다 (T051 D v1.7)', () => {
    let redis: RedisClient;
    beforeEach(async () => {
      redis = await testRedis();
    });

    it('비밀번호 변경 후 인덱스에 없던 기존 세션의 리프레시·액세스는 401, 새 쌍은 통과', async () => {
      const refreshTokens = new RedisRefreshTokenStore({ redis, idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 });
      const { app, config } = setup({}, { refreshTokens });
      const device = await signup(app);
      const profile = await unwrapTrpcData({
        res: await me(app, device.token),
        schema: currentUserResponseSchema,
      });
      const userId = profile.user?.id;
      expect(userId).toBeTruthy();
      const indexKey = `user-sessions:${userId}`;
      const sessionIds = await redis.smembers(indexKey);
      expect(sessionIds.length).toBeGreaterThan(0);
      await redis.srem(indexKey, ...sessionIds);
      // 같은 초 절삭이면 iat === cutoff 라 옛 토큰이 살아남는다. 배포 전 세션은 최소 1초 이전이다.
      await Bun.sleep(1100);

      const res = await app.request(
        trpcPath('auth.changePassword'),
        postJson({
          input: { currentPassword: SIGNUP_BODY.password, newPassword: 'brand-new-password-9' },
          headers: {
            ...bearer(device.token),
            Cookie: refreshCookieHeader({ config, token: device.refreshToken }),
            'X-Client': 'native',
          },
        }),
      );
      expect(res.status).toBe(200);
      // 인덱스에 없어 revokeAll이 놓친 기존 리프레시·액세스도 컷오프로 401
      expect((await refreshWith(app, config, device.refreshToken)).status).toBe(401);
      expect((await me(app, device.token)).status).toBe(401);
      const body = await unwrapTrpcData({ res, schema: changePasswordResponseSchema });
      expect((await me(app, body.tokens?.accessToken ?? '')).status).toBe(200);
      expect((await refreshWith(app, config, body.tokens?.refreshToken ?? '')).status).toBe(200);
    });
  });

  describe('보안 이벤트 로그 (T051 D, v1.6)', () => {
    const capture = () => {
      const { lines, logger } = recordingLogger();
      return { lines, logger, security: () => lines.filter(({ fields }) => fields?.category === 'security') };
    };
    const REQUEST_ID = 'req-d-0001-abcdef';

    it('changePassword → auth_password_changed (requestId·userId·ip), 비밀번호·토큰은 로그에 없다', async () => {
      const { lines, logger, security } = capture();
      const { app } = setup({ trustedProxyHops: 1 }, { logger });
      const { token } = await signup(app);
      const clientIp = '203.0.113.50';
      const res = await app.request(
        trpcPath('auth.changePassword'),
        postJson({
          input: { currentPassword: SIGNUP_BODY.password, newPassword: 'brand-new-password-9' },
          headers: { ...bearer(token), 'X-Request-Id': REQUEST_ID, 'X-Client': 'native', 'X-Forwarded-For': clientIp },
        }),
      );
      expect(res.status).toBe(200);
      const events = security().filter((e) => e.message === 'auth_password_changed');
      expect(events).toHaveLength(1);
      expect(events[0]?.fields?.requestId).toBe(REQUEST_ID);
      expect(typeof events[0]?.fields?.userId).toBe('string');
      expect(events[0]?.fields?.ip).toBe(clientIp);

      const body = await unwrapTrpcData({ res, schema: changePasswordResponseSchema });
      const dump = JSON.stringify(lines);
      for (const secret of [
        SIGNUP_BODY.password,
        'brand-new-password-9',
        token,
        body.tokens?.accessToken ?? 'x-none',
        body.tokens?.refreshToken ?? 'x-none',
      ]) {
        expect(dump).not.toContain(secret);
      }
      expect(dump).not.toContain(SIGNUP_BODY.email);
    });

    it('재확인 실패(403)에는 성공 이벤트가 남지 않는다', async () => {
      const { logger, security } = capture();
      const { app } = setup({}, { logger });
      const { token } = await signup(app);
      await app.request(
        trpcPath('auth.changePassword'),
        postJson({ input: { currentPassword: 'wrong-password', newPassword: 'new-password-1' }, headers: bearer(token) }),
      );
      await app.request(
        trpcPath('auth.deleteAccount'),
        postJson({ input: { password: 'wrong-password' }, headers: bearer(token) }),
      );
      // signup의 auth_signup은 남을 수 있다 — 재확인 실패로 계정 보호 성공 이벤트가 생기면 안 된다
      const names = security().map((e) => e.message);
      expect(names).not.toContain('auth_password_changed');
      expect(names).not.toContain('auth_logout_all');
      expect(names).not.toContain('auth_account_deleted');
    });

    it('logoutAll → auth_logout_all', async () => {
      const { lines, logger, security } = capture();
      const { app, users } = setup({ trustedProxyHops: 1 }, { logger });
      const { token, user } = await signup(app);
      const clientIp = '203.0.113.51';
      const res = await app.request(
        trpcPath('auth.logoutAll'),
        postJson({
          input: undefined,
          headers: { ...bearer(token), 'X-Request-Id': REQUEST_ID, 'X-Forwarded-For': clientIp },
        }),
      );
      expect(res.status).toBe(200);
      const events = security().filter((e) => e.message === 'auth_logout_all');
      expect(events).toHaveLength(1);
      expect(events[0]?.fields?.requestId).toBe(REQUEST_ID);
      expect(events[0]?.fields?.ip).toBe(clientIp);
      expect(JSON.stringify(lines)).not.toContain(token);
      expect(security().find((e) => e.message === 'auth_signup')?.fields).not.toHaveProperty('requestId');
      expect(users.auditEvents).toEqual([
        { event: 'auth_signup', userId: user.id, requestId: null },
        { event: 'auth_logout_all', userId: user.id, requestId: REQUEST_ID },
      ]);
    });

    it('deleteAccount → auth_account_deleted — userId만 남고 이메일·비밀번호는 없다', async () => {
      const { lines, logger, security } = capture();
      const { app } = setup({ trustedProxyHops: 1 }, { logger });
      const { token } = await signup(app);
      const clientIp = '203.0.113.52';
      const res = await app.request(
        trpcPath('auth.deleteAccount'),
        postJson({
          input: { password: SIGNUP_BODY.password },
          headers: { ...bearer(token), 'X-Request-Id': REQUEST_ID, 'X-Forwarded-For': clientIp },
        }),
      );
      expect(res.status).toBe(200);
      const events = security().filter((e) => e.message === 'auth_account_deleted');
      expect(events).toHaveLength(1);
      expect(events[0]?.fields).toMatchObject({ category: 'security', requestId: REQUEST_ID, ip: clientIp });
      expect(typeof events[0]?.fields?.userId).toBe('string');
      const dump = JSON.stringify(lines);
      expect(dump).not.toContain(SIGNUP_BODY.password);
      expect(dump).not.toContain(SIGNUP_BODY.email);
      expect(dump).not.toContain(token);
    });
  });

  describe('감사 기록 (PostgreSQL)', () => {
    const NEW_PASSWORD = 'brand-new-password-9';
    const changePassword = {
      path: 'auth.changePassword',
      input: { currentPassword: SIGNUP_BODY.password, newPassword: NEW_PASSWORD },
    };
    const logoutAll = { path: 'auth.logoutAll', input: undefined };
    const deleteAccount = { path: 'auth.deleteAccount', input: { password: SIGNUP_BODY.password } };

    async function auditedApp() {
      const { app, refreshTokens } = await setupSql({ logRequests: true, trustedProxyHops: 1 });
      const signedUp = await signup(app);
      const signupEvent = {
        event: 'auth_signup' as const,
        userId: signedUp.user.id,
        requestId: signedUp.res.headers.get('x-request-id'),
      };
      const call = ({ path, input }: { path: string; input: unknown }, token = signedUp.token) =>
        app.request(
          trpcPath(path),
          postJson({ input, headers: { ...bearer(token), ...NATIVE_CLIENT_HEADERS, 'X-Forwarded-For': '203.0.113.60' } }),
        );
      return { refreshTokens, signedUp, signupEvent, call };
    }

    it('비밀번호 변경·모두 로그아웃·계정 삭제는 그 응답의 요청 id로 남고, 이메일·비밀번호·토큰·IP는 없다', async () => {
      const { signedUp, signupEvent, call } = await auditedApp();
      const userId = signedUp.user.id;

      const changed = await call(changePassword);
      expect(changed.status).toBe(200);
      const { tokens } = await unwrapTrpcData({ res: changed, schema: changePasswordResponseSchema });
      const deleted = await call({ ...deleteAccount, input: { password: NEW_PASSWORD } }, tokens?.accessToken ?? '');
      expect(deleted.status).toBe(200);

      const owner = await ownerDatabase();
      const rows = await owner.selectFrom('audit_events').selectAll().orderBy('occurred_at').execute();
      expect(rows.map((row) => ({ event: row.event, userId: row.user_id, requestId: row.request_id }))).toEqual([
        signupEvent,
        { event: 'auth_password_changed', userId, requestId: changed.headers.get('x-request-id') },
        { event: 'auth_account_delete_started', userId, requestId: deleted.headers.get('x-request-id') },
        { event: 'auth_account_deleted', userId, requestId: deleted.headers.get('x-request-id') },
      ]);
      const dump = JSON.stringify(rows);
      const secrets = [
        SIGNUP_BODY.email,
        SIGNUP_BODY.password,
        NEW_PASSWORD,
        signedUp.token,
        signedUp.refreshToken,
        tokens?.accessToken ?? 'x-none',
        tokens?.refreshToken ?? 'x-none',
        '203.0.113.60',
      ];
      for (const secret of secrets) expect(dump).not.toContain(secret);
    });

    it('모든 기기에서 로그아웃은 auth_logout_all 하나로 남는다', async () => {
      const { signedUp, signupEvent, call } = await auditedApp();
      const res = await call(logoutAll);
      expect(res.status).toBe(200);
      expect(await storedAuditEvents()).toEqual([
        signupEvent,
        { event: 'auth_logout_all', userId: signedUp.user.id, requestId: res.headers.get('x-request-id') },
      ]);
    });

    for (const { request, event } of [
      { request: changePassword, event: 'auth_password_changed' as const },
      { request: logoutAll, event: 'auth_logout_all' as const },
      { request: deleteAccount, event: 'auth_account_delete_started' as const },
    ]) {
      it(`${request.path}가 users를 바꾼 뒤 세션 폐기에서 실패해 500이어도 ${event}는 남는다`, async () => {
        const { refreshTokens, signedUp, signupEvent, call } = await auditedApp();
        refreshTokens.revokeAllForUser = () => Promise.reject(new Error('redis down'));

        const res = await call(request);

        expect(res.status).toBe(500);
        expect(await storedAuditEvents()).toEqual([
          signupEvent,
          { event, userId: signedUp.user.id, requestId: res.headers.get('x-request-id') },
        ]);
      });
    }
  });
});
