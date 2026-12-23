import { describe, expect, it } from 'bun:test';
import { authResponseSchema, CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import * as v from 'valibot';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { serializeAuthCookieRemovals } from '#bff/modules/auth/cookies';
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
import {
  DEVELOPMENT_ACCESS_COOKIE,
  DEVELOPMENT_REFRESH_COOKIE,
  MAX_SESSION_CUTOFF_CACHE_TTL_MS,
  PRODUCTION_ACCESS_COOKIE,
  PRODUCTION_REFRESH_COOKIE,
} from '#bff/platform/config/session';
import type { Logger } from '#bff/platform/logging';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';

// T052 B — `__Host-` 쿠키: 프로덕션은 접두사 이름으로만 쓰고 읽는다(T162).

const WEB_ORIGIN = 'https://tooday.app';
const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };

/** 프로덕션과 같은 쿠키 설정(Secure + `__Host-`). HSTS 등 나머지는 테스트 기본값. */
function setup() {
  const config: BffConfig = {
    port: 0,
    allowedOrigins: [WEB_ORIGIN],
    accessCookieName: PRODUCTION_ACCESS_COOKIE,
    refreshCookieName: PRODUCTION_REFRESH_COOKIE,
    cookieSecure: true,
    trustedProxyHops: 0,
    rateLimits: DEFAULT_RATE_LIMITS,
    sseMaxConnectionsPerUser: DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
    sseMaxLifetimeMs: DEFAULT_SSE_MAX_LIFETIME_MS,
    jwtSecret: 'test-only-not-a-secret-cookie-prefix',
    emailHashSecret: 'test-only-not-a-secret-email-hash',
    accessTtlMs: 60_000,
    refreshIdleTtlMs: 60_000,
    refreshAbsoluteTtlMs: 120_000,
    databaseUrl: '',
    pgPoolSize: 1,
    redisUrl: null,
    logFormat: 'pretty',
    logRequests: false,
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
    logger: silentLogger,
  });
  return { app, config };
}

type TestApp = ReturnType<typeof setup>['app'];

const trpcPath = (procedure: string) => `${TRPC_ENDPOINT}/${procedure}`;

function post(input: unknown, headers: Record<string, string> = {}): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: WEB_ORIGIN, ...headers },
    body: JSON.stringify(input),
  };
}

const nativeTokensSchema = v.object({ ...authResponseSchema.entries, accessToken: v.string(), refreshToken: v.string() });
const currentUserSchema = v.object({
  result: v.object({ data: v.object({ user: v.nullable(v.object({ email: v.string() })) }) }),
});

/** 네이티브 가입으로 토큰을 받아 쿠키 시나리오에 쓴다. */
async function signup(app: TestApp, email: string) {
  const res = await app.request(
    trpcPath('auth.signup'),
    post({ email, password: 'test-only-password-1', name: '쿠키' }, { [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND }),
  );
  expect(res.status).toBe(200);
  const envelope = v.parse(v.object({ result: v.object({ data: nativeTokensSchema }) }), await res.json());
  return envelope.result.data;
}

async function currentEmail(app: TestApp, cookie: string): Promise<{ status: number; email: string | null }> {
  const res = await app.request(trpcPath('auth.getCurrentUser'), { headers: { Cookie: cookie } });
  if (res.status !== 200) return { status: res.status, email: null };
  const body = v.parse(currentUserSchema, await res.json());
  return { status: 200, email: body.result.data.user?.email ?? null };
}

function cookieNamed(setCookies: string[], name: string): string | undefined {
  return setCookies.find((cookie) => cookie.startsWith(`${name}=`));
}

describe('__Host- 인증 쿠키 (T052 B)', () => {
  it('웹 로그인은 __Host- 이름으로 Secure·Path=/·Domain 없이 쓰고, 접두사 없는 이름은 쓰지 않는다', async () => {
    const { app } = setup();
    await signup(app, 'web@tooday.app');
    const res = await app.request(trpcPath('auth.login'), post({ email: 'web@tooday.app', password: 'test-only-password-1' }));
    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie();
    for (const name of [PRODUCTION_ACCESS_COOKIE, PRODUCTION_REFRESH_COOKIE]) {
      const cookie = cookieNamed(setCookies, name);
      expect(cookie).toBeDefined();
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('Path=/');
      expect(cookie).toContain('HttpOnly');
      expect(cookie?.toLowerCase()).not.toContain('domain=');
    }
    expect(setCookies).toHaveLength(2);
  });

  it('새 이름 액세스 쿠키로 인증된다', async () => {
    const { app } = setup();
    const { accessToken } = await signup(app, 'new@tooday.app');
    expect(await currentEmail(app, `${PRODUCTION_ACCESS_COOKIE}=${accessToken}`)).toEqual({
      status: 200,
      email: 'new@tooday.app',
    });
  });

  it.each([DEVELOPMENT_ACCESS_COOKIE, 'tooday_at'])('접두사 없는 이름(%s) 액세스 쿠키는 자격증명이 아니다', async (name) => {
    const { app } = setup();
    const { accessToken } = await signup(app, `${name}@tooday.app`);
    expect(await currentEmail(app, `${name}=${accessToken}`)).toEqual({ status: 200, email: null });
  });

  it('접두사 없는 이름이 함께 실려도 __Host- 이름만 본다', async () => {
    const { app } = setup();
    const a = await signup(app, 'a@tooday.app');
    const b = await signup(app, 'b@tooday.app');
    expect(
      await currentEmail(app, `${DEVELOPMENT_ACCESS_COOKIE}=${b.accessToken}; ${PRODUCTION_ACCESS_COOKIE}=${a.accessToken}`),
    ).toEqual({ status: 200, email: 'a@tooday.app' });
    expect(
      (await currentEmail(app, `${PRODUCTION_ACCESS_COOKIE}=invalid; ${DEVELOPMENT_ACCESS_COOKIE}=${b.accessToken}`)).status,
    ).toBe(401);
  });

  it.each([DEVELOPMENT_REFRESH_COOKIE, 'tooday_rt'])(
    '접두사 없는 이름(%s)의 리프레시 쿠키로는 회전하지 않는다(세션 고정 경로 차단)',
    async (name) => {
      const { app, config } = setup();
      const { refreshToken } = await signup(app, `fixation-${name}@tooday.app`);
      const res = await app.request(trpcPath('auth.refresh'), post({}, { Cookie: `${name}=${refreshToken}` }));
      expect(res.status).toBe(401);
      expect(res.headers.getSetCookie()).toEqual(serializeAuthCookieRemovals(config));
    },
  );

  it('__Host- 리프레시 쿠키로 회전하면 새 이름 두 개만 쓰고, 함께 실린 접두사 없는 쿠키는 건드리지 않는다', async () => {
    const { app } = setup();
    const { refreshToken } = await signup(app, 'rotate@tooday.app');
    const res = await app.request(
      trpcPath('auth.refresh'),
      post({}, { Cookie: `${PRODUCTION_REFRESH_COOKIE}=${refreshToken}; ${DEVELOPMENT_REFRESH_COOKIE}=stale` }),
    );
    expect(res.status).toBe(200);
    const setCookies = res.headers.getSetCookie();
    expect(cookieNamed(setCookies, PRODUCTION_ACCESS_COOKIE)).toContain('Max-Age=60');
    expect(cookieNamed(setCookies, PRODUCTION_REFRESH_COOKIE)).toContain('Max-Age=120');
    expect(setCookies).toHaveLength(2);
  });

  it('로그아웃은 __Host- 쿠키 두 개를 같은 속성으로 지운다', async () => {
    const { app } = setup();
    const { accessToken, refreshToken } = await signup(app, 'logout@tooday.app');
    const res = await app.request(
      trpcPath('auth.logout'),
      post({}, { Cookie: `${PRODUCTION_ACCESS_COOKIE}=${accessToken}; ${PRODUCTION_REFRESH_COOKIE}=${refreshToken}` }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie()).toEqual([
      `${PRODUCTION_ACCESS_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`,
      `${PRODUCTION_REFRESH_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`,
    ]);
  });

  it('CSRF: Origin 없는 POST에 __Host- 리프레시 쿠키가 실리면 Referer 없을 때 403', async () => {
    const { app } = setup();
    const { refreshToken } = await signup(app, 'csrf@tooday.app');
    const res = await app.request(trpcPath('auth.refresh'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `${PRODUCTION_REFRESH_COOKIE}=${refreshToken}` },
      body: '{}',
    });
    expect(res.status).toBe(403);
  });

  it('SSE는 __Host- 액세스 쿠키로 연결된다', async () => {
    const { app } = setup();
    const { accessToken } = await signup(app, 'sse@tooday.app');
    const current = await app.request(SYNC_EVENTS_PATH, { headers: { Cookie: `${PRODUCTION_ACCESS_COOKIE}=${accessToken}` } });
    expect(current.status).toBe(200);
    await current.body?.cancel();
  });

  it.each([DEVELOPMENT_ACCESS_COOKIE, 'tooday_at'])('SSE는 접두사 없는 이름(%s) 액세스 쿠키를 읽지 않는다', async (name) => {
    const { app } = setup();
    const { accessToken } = await signup(app, `sse-${name}@tooday.app`);
    const unprefixed = await app.request(SYNC_EVENTS_PATH, { headers: { Cookie: `${name}=${accessToken}` } });
    expect(unprefixed.status).toBe(401);
  });
});
