/** T052 A: 흔한 비밀번호 차단이 가입·비밀번호 변경 경계에서 422로 동작하는지 (로그인은 영향 없음) */
import { describe, expect, it } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
} from '#bff/modules/task/adapters/memory';
import type { BffConfig } from '#bff/platform/config';
import {
  DEFAULT_PASSWORD_HASH_LIMITS,
  DEFAULT_RATE_LIMITS,
  DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
  DEFAULT_SSE_MAX_LIFETIME_MS,
  DEFAULT_USER_QUOTAS,
} from '#bff/platform/config/limits';
import { MAX_SESSION_CUTOFF_CACHE_TTL_MS } from '#bff/platform/config/session';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';

const config: BffConfig = {
  port: 0,
  allowedOrigins: ['http://localhost:3000'],
  accessCookieName: 'tooday_access',
  refreshCookieName: 'tooday_refresh',
  cookieSecure: false,
  jwtSecret: 'test-only-not-a-secret-password-policy',
  emailHashSecret: 'test-only-not-a-secret-email-hash',
  accessTtlMs: 60_000,
  refreshIdleTtlMs: 60_000,
  refreshAbsoluteTtlMs: 120_000,
  databaseUrl: '',
  pgPoolSize: 1,
  redisUrl: null,
  logFormat: 'json',
  logRequests: false,
  trustedProxyHops: 0,
  rateLimits: DEFAULT_RATE_LIMITS,
  sseMaxConnectionsPerUser: DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
  sseMaxLifetimeMs: DEFAULT_SSE_MAX_LIFETIME_MS,
  isProduction: false,
  bodyLimitBytes: 100 * 1024,
  pgTimeouts: {
    statementTimeoutMs: 10_000,
    idleInTransactionTimeoutMs: 10_000,
    connectTimeoutMs: 5_000,
    queryResponseTimeoutMs: 30_000,
  },
  quotas: DEFAULT_USER_QUOTAS,
  passwordHash: DEFAULT_PASSWORD_HASH_LIMITS,
  sessionCutoffCacheTtlMs: MAX_SESSION_CUTOFF_CACHE_TTL_MS,
};

const GOOD_PASSWORD = 'correct-horse-battery';
const NATIVE = { [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };

function setup() {
  const users = new InMemoryUserStore();
  const counter = new InMemorySyncCounter();
  const tasks = new InMemoryTaskStore(counter, config.quotas.tasksPerUser);
  const projects = new InMemoryProjectStore(counter, config.quotas.projectsPerUser);
  const limiter = new MemoryRateLimiter();
  const app = createApp({
    config,
    users,
    userReader: users,
    refreshTokens: new InMemoryRefreshTokenStore({
      idleTtlMs: config.refreshIdleTtlMs,
      absoluteTtlMs: config.refreshAbsoluteTtlMs,
    }),
    accessTokens: createAccessTokenService({ secret: config.jwtSecret, ttlMs: config.accessTtlMs }),
    tasks,
    projects,
    taskSync: new InMemoryTaskSyncReader(tasks, projects),
    sync: new InMemorySyncBroker(),
    rateLimiters: { memory: limiter, open: limiter },
  });
  return { app, users };
}

type TestApp = ReturnType<typeof setup>['app'];

function post(input: unknown, token?: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000',
      ...NATIVE,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(input),
  };
}

const signup = (app: TestApp, email: string, password: string) =>
  app.request(`${TRPC_ENDPOINT}/auth.signup`, post({ email, password, name: '테스터' }));

async function signupOk(app: TestApp, email = 'policy@tooday.app') {
  const res = await signup(app, email, GOOD_PASSWORD);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: { data: { accessToken: string } } };
  return body.result.data.accessToken;
}

async function expectPasswordTooCommon(res: Response) {
  expect(res.status).toBe(422);
  const body = (await res.json()) as { error: { message: string; data?: { code?: string; appCode?: string } } };
  expect(body.error.message).toBe('너무 흔하거나 추측하기 쉬운 비밀번호입니다.');
  expect(body.error.data?.code).toBe('UNPROCESSABLE_CONTENT');
  expect(body.error.data?.appCode).toBe('PASSWORD_TOO_COMMON');
}

describe('가입 — 흔한 비밀번호 차단 (T052 A)', () => {
  it('흔한 비밀번호는 422 PASSWORD_TOO_COMMON이고 계정이 만들어지지 않는다', async () => {
    const { app, users } = setup();
    for (const password of ['password1', 'Password1', '12345678', 'qwertyuiop']) {
      await expectPasswordTooCommon(await signup(app, 'weak@tooday.app', password));
    }
    expect(await users.verifyCredentials({ email: 'weak@tooday.app', password: 'password1' })).toBeNull();
  });

  it('이메일 로컬파트와 같은 비밀번호는 대소문자와 상관없이 422다', async () => {
    const { app } = setup();
    await expectPasswordTooCommon(await signup(app, 'Handle-Ab-12345@tooday.app', 'handle-ab-12345'));
  });

  it('흔하지 않은 비밀번호는 가입된다', async () => {
    const { app } = setup();
    expect((await signup(app, 'ok@tooday.app', GOOD_PASSWORD)).status).toBe(200);
  });
});

describe('로그인 — 정책을 적용하지 않는다 (T052 A)', () => {
  it('정책 도입 전에 흔한 비밀번호로 가입한 기존 사용자는 그대로 로그인된다', async () => {
    const { app, users } = setup();
    await users.create({ email: 'legacy@tooday.app', password: 'password1', name: '기존', requestId: null });
    const res = await app.request(`${TRPC_ENDPOINT}/auth.login`, post({ email: 'legacy@tooday.app', password: 'password1' }));
    expect(res.status).toBe(200);
  });
});

describe('비밀번호 변경 — 새 비밀번호 정책 (T052 A)', () => {
  const change = (app: TestApp, token: string, newPassword: string) =>
    app.request(`${TRPC_ENDPOINT}/auth.changePassword`, post({ currentPassword: GOOD_PASSWORD, newPassword }, token));

  it('흔한 새 비밀번호는 422이고 비밀번호·세션은 그대로다', async () => {
    const { app, users } = setup();
    const token = await signupOk(app);
    await expectPasswordTooCommon(await change(app, token, 'password1'));
    expect(await users.verifyCredentials({ email: 'policy@tooday.app', password: GOOD_PASSWORD })).not.toBeNull();
    const me = await app.request(`${TRPC_ENDPOINT}/auth.getCurrentUser`, { headers: { Authorization: `Bearer ${token}` } });
    expect(me.status).toBe(200);
  });

  it('이메일 로컬파트와 같은 새 비밀번호도 422다', async () => {
    const { app } = setup();
    const token = await signupOk(app, 'my-local-part-1@tooday.app');
    await expectPasswordTooCommon(await change(app, token, 'My-Local-Part-1'));
  });

  it('흔하지 않은 새 비밀번호는 변경된다', async () => {
    const { app } = setup();
    const token = await signupOk(app);
    expect((await change(app, token, 'another-strong-passphrase')).status).toBe(200);
  });
});
