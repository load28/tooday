import { afterEach, describe, expect, it } from 'bun:test';
import { authResponseSchema, CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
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
import type { UserReader } from '#bff/modules/user/ports';
import type { BffConfig } from '#bff/platform/config';
import {
  DEFAULT_PASSWORD_HASH_LIMITS,
  DEFAULT_RATE_LIMITS,
  DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
  DEFAULT_SSE_MAX_LIFETIME_MS,
  DEFAULT_USER_QUOTAS,
} from '#bff/platform/config/limits';
import { MAX_SESSION_CUTOFF_CACHE_TTL_MS } from '#bff/platform/config/session';
import type { Logger } from '#bff/platform/logging';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { INTERNAL_ERROR_PUBLIC_MESSAGE } from '#bff/trpc/error-formatter';
import { type AppRouterDeps, createAppRouter } from '#bff/trpc/router';

// T051 B — HTTP 경계 방어가 실제 요청에서 막히는지 재현한다.

const WEB_ORIGIN = 'http://localhost:3000';
const EVIL_ORIGIN = 'https://evil.example';

const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };

function setup({
  config: overrides = {},
  userReader,
  logger = silentLogger,
}: {
  config?: Partial<BffConfig>;
  userReader?: UserReader;
  logger?: Logger;
} = {}) {
  const config: BffConfig = {
    port: 0,
    allowedOrigins: [WEB_ORIGIN],
    accessCookieName: 'tooday_access',
    refreshCookieName: 'tooday_refresh',
    cookieSecure: false,
    trustedProxyHops: 0,
    rateLimits: DEFAULT_RATE_LIMITS,
    sseMaxConnectionsPerUser: DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
    sseMaxLifetimeMs: DEFAULT_SSE_MAX_LIFETIME_MS,
    jwtSecret: 'test-secret',
    emailHashSecret: 'test-email-hash-secret',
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
    ...overrides,
  };
  const users = new InMemoryUserStore();
  const counter = new InMemorySyncCounter();
  const tasks = new InMemoryTaskStore(counter, config.quotas.tasksPerUser);
  const projects = new InMemoryProjectStore(counter, config.quotas.projectsPerUser);
  const limiter = new MemoryRateLimiter();
  const app = createApp({
    config,
    users,
    userReader: userReader ?? users,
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
    logger,
  });
  return { app, config };
}

type TestApp = ReturnType<typeof setup>['app'];

const trpcPath = (procedure: string) => `${TRPC_ENDPOINT}/${procedure}`;

/** 네이티브 가입(`X-Client: native`, Origin 없음) — 토큰을 본문으로 받아 쿠키·Bearer 시나리오에 쓴다. */
async function signup(app: TestApp) {
  const res = await app.request(trpcPath('auth.signup'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND },
    body: JSON.stringify({ email: 'edge@tooday.app', password: 'tooday-pass-123', name: '경계' }),
  });
  expect(res.status).toBe(200);
  const envelope = v.parse(v.object({ result: v.object({ data: authResponseSchema }) }), await res.json());
  const { user, accessToken, refreshToken } = envelope.result.data;
  if (!accessToken || !refreshToken) throw new Error('네이티브 가입 응답에 토큰이 없다');
  return { user, accessToken, refreshToken };
}

async function errorCode(res: Response): Promise<string> {
  const body = v.parse(v.object({ error: v.object({ code: v.string() }) }), await res.json());
  return body.error.code;
}

describe('보안 헤더 (BFF)', () => {
  it('모든 응답(정상·404)에 API용 보안 헤더를 붙이고 개발에서는 HSTS를 안 붙인다', async () => {
    const { app } = setup();
    for (const path of ['/health', '/no-such-path']) {
      const res = await app.request(path);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('referrer-policy')).toBe('no-referrer');
      expect(res.headers.get('cross-origin-resource-policy')).toBe('same-site');
      expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'");
      expect(res.headers.get('strict-transport-security')).toBeNull();
    }
  });

  it('프로덕션에서는 HSTS 1년 + includeSubDomains', async () => {
    const { app } = setup({ config: { isProduction: true } });
    const res = await app.request('/health');
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
  });
});

describe('CORS 노출 헤더', () => {
  it('웹이 429의 Retry-After를 읽을 수 있게 노출한다', async () => {
    const { app } = setup();
    const res = await app.request('/health', { headers: { Origin: WEB_ORIGIN } });
    expect(res.headers.get('access-control-expose-headers')).toContain('Retry-After');
  });
});

describe('CSRF — 쿠키 요청의 Origin 검사', () => {
  const logout = (headers: Record<string, string>) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({}),
  });

  it('다른 origin에서 쿠키를 실은 POST는 403 FORBIDDEN_ORIGIN', async () => {
    const { app } = setup();
    const { accessToken } = await signup(app);
    const res = await app.request(
      trpcPath('auth.logout'),
      logout({ Cookie: `tooday_access=${accessToken}`, Origin: EVIL_ORIGIN }),
    );
    expect(res.status).toBe(403);
    expect(await errorCode(res)).toBe('FORBIDDEN_ORIGIN');
  });

  it('차단 시 forbidden_origin 보안 이벤트를 남기되 쿠키·토큰 원문은 로그에 없다', async () => {
    const warnings: { message: string; fields: Record<string, unknown> }[] = [];
    const logger: Logger = { ...silentLogger, warn: (message, fields = {}) => warnings.push({ message, fields }) };
    const { app } = setup({ config: { logRequests: true }, logger });
    const { accessToken } = await signup(app);
    await app.request(
      trpcPath('auth.logout'),
      logout({ Cookie: `tooday_access=${accessToken}`, Origin: EVIL_ORIGIN, 'X-Request-Id': 'req-evil-0001' }),
    );
    expect(warnings.filter((w) => w.message === 'forbidden_origin')).toEqual([
      {
        message: 'forbidden_origin',
        fields: {
          category: 'security',
          requestId: 'req-evil-0001',
          origin: EVIL_ORIGIN,
          method: 'POST',
          path: trpcPath('auth.logout'),
        },
      },
    ]);
    expect(JSON.stringify(warnings)).not.toContain(accessToken);
  });

  it('Origin·Referer가 모두 없는 쿠키 POST는 403', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('auth.refresh'), logout({ Cookie: 'tooday_refresh=whatever' }));
    expect(res.status).toBe(403);
  });

  it('Origin이 없으면 Referer의 origin으로 판단한다', async () => {
    const { app } = setup();
    const { accessToken } = await signup(app);
    const cookie = `tooday_access=${accessToken}`;
    const bad = await app.request(trpcPath('auth.logout'), logout({ Cookie: cookie, Referer: `${EVIL_ORIGIN}/page` }));
    expect(bad.status).toBe(403);
    const good = await app.request(trpcPath('auth.logout'), logout({ Cookie: cookie, Referer: `${WEB_ORIGIN}/settings` }));
    expect(good.status).toBe(200);
  });

  it('허용 origin의 쿠키 POST는 통과한다', async () => {
    const { app } = setup();
    const { accessToken } = await signup(app);
    const res = await app.request(
      trpcPath('auth.logout'),
      logout({ Cookie: `tooday_access=${accessToken}`, Origin: WEB_ORIGIN }),
    );
    expect(res.status).toBe(200);
  });

  it('쿠키 없이 Bearer만 쓰는 네이티브 요청은 Origin 없이도 면제', async () => {
    const { app } = setup();
    const { accessToken } = await signup(app);
    const res = await app.request(trpcPath('auth.logout'), logout({ Authorization: `Bearer ${accessToken}` }));
    expect(res.status).toBe(200);
  });

  it('로그인 CSRF — 쿠키가 없어도 Origin이 허용 목록 밖이면 login·signup은 403', async () => {
    const { app } = setup();
    for (const procedure of ['auth.login', 'auth.signup']) {
      const res = await app.request(trpcPath(procedure), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: EVIL_ORIGIN },
        body: JSON.stringify({ email: 'victim@example.com', password: 'password-1234' }),
      });
      expect(res.status).toBe(403);
      expect(await errorCode(res)).toBe('FORBIDDEN_ORIGIN');
    }
  });

  it('Origin: null(샌드박스 iframe)인 쿠키 없는 POST도 403', async () => {
    const { app } = setup();
    const res = await app.request(trpcPath('auth.login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'null' },
      body: JSON.stringify({ email: 'victim@example.com', password: 'password-1234' }),
    });
    expect(res.status).toBe(403);
  });

  it('Origin 없는 쿠키 없는 POST(네이티브 로그인)는 지금처럼 통과한다', async () => {
    const { app } = setup();
    await signup(app);
    const res = await app.request(trpcPath('auth.login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'victim@example.com', password: 'password-1234' }),
    });
    expect(res.status).not.toBe(403);
  });

  it('GET은 검사하지 않는다(상태 변경 없음)', async () => {
    const { app } = setup();
    const { accessToken } = await signup(app);
    const res = await app.request(trpcPath('auth.getCurrentUser'), {
      headers: { Cookie: `tooday_access=${accessToken}`, Origin: EVIL_ORIGIN },
    });
    expect(res.status).toBe(200);
  });
});

describe('GET 부작용 금지', () => {
  it('모든 mutation 프로시저는 GET으로 부르면 거부된다(405)', async () => {
    const { app } = setup();
    // 의존성은 프로시저 정의를 나열하는 데만 쓰므로 비워 둔다
    const procedures = createAppRouter({} as AppRouterDeps)._def.procedures as unknown as Record<
      string,
      { _def: { type: string } }
    >;
    const mutations = Object.entries(procedures)
      .filter(([, procedure]) => procedure._def.type === 'mutation')
      .map(([path]) => path);
    expect(mutations.length).toBeGreaterThan(0);
    for (const path of mutations) {
      const res = await app.request(`${trpcPath(path)}?input=${encodeURIComponent('{}')}`);
      expect({ path, status: res.status }).toEqual({ path, status: 405 });
    }
  });
});

describe('tRPC POST Content-Type', () => {
  it('application/json이 아니면 415 (form·text/plain 위조 경로 차단)', async () => {
    const { app } = setup();
    for (const contentType of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
      const res = await app.request(trpcPath('auth.login'), {
        method: 'POST',
        headers: { 'Content-Type': contentType, Origin: WEB_ORIGIN },
        body: JSON.stringify({ email: 'a@b.c', password: 'tooday-pass-123' }),
      });
      expect(res.status).toBe(415);
      expect(await errorCode(res)).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
  });

  it('Content-Type이 없으면 415, charset 파라미터가 붙은 JSON은 허용', async () => {
    const { app } = setup();
    const missing = await app.request(trpcPath('auth.login'), { method: 'POST', body: '{}' });
    expect(missing.status).toBe(415);
    const withCharset = await app.request(trpcPath('auth.signup'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ email: 'charset@tooday.app', password: 'tooday-pass-123', name: '문자셋' }),
    });
    expect(withCharset.status).toBe(200);
  });
});

describe('바디 크기 제한', () => {
  // `{"pad":"` + x*n + `"}` = 정확히 bytes 바이트인 JSON
  const bodyOfSize = (bytes: number) => `{"pad":"${'x'.repeat(bytes - 10)}"}`;

  it('100KB를 넘는 바디는 413 PAYLOAD_TOO_LARGE', async () => {
    const { app } = setup();
    const body = bodyOfSize(101 * 1024);
    expect(new TextEncoder().encode(body).byteLength).toBe(101 * 1024);
    const res = await app.request(trpcPath('auth.login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEB_ORIGIN },
      body,
    });
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('PAYLOAD_TOO_LARGE');
  });

  it('Content-Length 없이 스트림으로 보내도 상한을 넘으면 413', async () => {
    const { app } = setup();
    const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.close();
      },
    });
    const res = await app.request(
      new Request(`http://localhost${trpcPath('auth.login')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: stream,
        // @ts-expect-error — Bun/Fetch 스트림 바디 옵션(lib.dom 타입에 없음)
        duplex: 'half',
      }),
    );
    expect(res.status).toBe(413);
  });

  it('경계: 정확히 100KB는 통과(이후 입력 검증 400), 1바이트 넘으면 413', async () => {
    const { app } = setup();
    const send = (body: string) =>
      app.request(trpcPath('auth.login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: WEB_ORIGIN },
        body,
      });
    const atLimit = bodyOfSize(100 * 1024);
    expect(new TextEncoder().encode(atLimit).byteLength).toBe(100 * 1024);
    expect((await send(atLimit)).status).toBe(400);
    expect((await send(bodyOfSize(100 * 1024 + 1))).status).toBe(413);
  });
});

describe('에러 노출 차단', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  const explodingReader: UserReader = {
    findById: async () => {
      throw new Error('db connection refused at 10.0.0.5:5432');
    },
  };

  async function internalErrorBody() {
    const { app } = setup({ userReader: explodingReader });
    const { accessToken } = await signup(app);
    const res = await app.request(trpcPath('auth.getCurrentUser'), { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(res.status).toBe(500);
    return JSON.stringify(await res.json());
  }

  it('프로덕션에서 INTERNAL_SERVER_ERROR는 고정 문구로 바꾸고 내부 메시지·스택을 숨긴다', async () => {
    process.env.NODE_ENV = 'production';
    const body = await internalErrorBody();
    expect(body).toContain(INTERNAL_ERROR_PUBLIC_MESSAGE);
    expect(body).not.toContain('10.0.0.5');
    expect(body).not.toContain('"stack"');
    expect(body).not.toContain('appCode');
  });

  it('프로덕션에서도 DomainError 메시지는 유지한다', async () => {
    process.env.NODE_ENV = 'production';
    const { app } = setup();
    await signup(app);
    const res = await app.request(trpcPath('auth.login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEB_ORIGIN },
      body: JSON.stringify({ email: 'edge@tooday.app', password: 'wrong-password' }),
    });
    expect(res.status).toBe(401);
    const json = (await res.json()) as { error?: { message?: string; data?: { appCode?: string; stack?: string } } };
    expect(json.error?.message).toBe('이메일 또는 비밀번호가 올바르지 않습니다.');
    expect(json.error?.data?.appCode).toBe('INVALID_CREDENTIALS');
    expect(json.error?.data).not.toHaveProperty('stack');
  });

  it('개발에서는 디버깅을 위해 원래 메시지를 보여 준다', async () => {
    process.env.NODE_ENV = 'test';
    const body = await internalErrorBody();
    expect(body).toContain('10.0.0.5');
  });
});

describe('쿠키 제거 속성', () => {
  it('삭제 쿠키도 설정 쿠키와 같은 HttpOnly·SameSite·Path(+프로덕션 Secure)를 쓴다', async () => {
    const { app, config } = setup({ config: { cookieSecure: true } });
    const { accessToken } = await signup(app);
    const res = await app.request(trpcPath('auth.logout'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: WEB_ORIGIN, Cookie: `tooday_access=${accessToken}` },
      body: JSON.stringify({}),
    });
    const removals = res.headers.getSetCookie();
    expect(removals).toEqual(serializeAuthCookieRemovals(config));
    for (const removal of removals) {
      expect(removal).toContain('Max-Age=0');
      expect(removal).toContain('HttpOnly');
      expect(removal).toContain('Secure');
      expect(removal).toContain('SameSite=Lax');
      expect(removal).toContain('Path=/');
    }
  });
});
