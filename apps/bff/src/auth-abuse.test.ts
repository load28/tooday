/**
 * T051-A 인증·남용 방지 통합 테스트 — 실제 Hono 앱(createApp)에 요청을 보내 검증한다.
 * 레이트 리밋(로그인·가입·리프레시·전역), 429 + Retry-After, 웹/네이티브 토큰 응답 분기,
 * Bearer 로그아웃 폐기, SSE 동시 연결 상한·최대 수명, 보안 이벤트 로그(원문 미기록).
 */
import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, SYNC_CONNECTION_PARAM, SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import type { AppDeps } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import type { BffConfig } from '#bff/platform/config';
import { DEFAULT_RATE_LIMITS, type RateLimitsConfig } from '#bff/platform/config/limits';
import { testConfig } from '#bff/platform/config/testing';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { createEmailHasher } from '#bff/platform/security-events';
import type { SseSlot, SseSlotStore } from '#bff/platform/sse-slots';
import type { SyncBroker, TakenSeat } from '#bff/platform/sync-broker';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { recordingLogger, silentLogger } from '#bff/platform/testing';
import { memoryStores, signalledRetryMs, testApp } from '#bff/testing';

const JWT_SECRET = 'test-secret';
const EMAIL_HASH_SECRET = 'test-email-hash-secret-not-jwt';
const EMAIL = 'abuse-test@tooday.app';
const PASSWORD = 'correct-horse-battery';

function setup({
  rateLimits = {},
  overrides = {},
  sync,
  sseSlots = null,
  takeovers = new InMemorySyncBroker({ logger: silentLogger }),
}: {
  rateLimits?: Partial<RateLimitsConfig>;
  overrides?: Partial<BffConfig>;
  sync?: SyncBroker;
  sseSlots?: AppDeps['sseSlots'];
  takeovers?: AppDeps['takeovers'];
} = {}) {
  const config = testConfig({
    jwtSecret: JWT_SECRET,
    emailHashSecret: EMAIL_HASH_SECRET,
    // XFF 오른쪽 1번째를 클라이언트 IP로 — 테스트가 요청마다 IP를 고를 수 있게
    trustedProxyHops: 1,
    rateLimits: { ...DEFAULT_RATE_LIMITS, ...rateLimits },
    ...overrides,
  });
  const { lines, logger } = recordingLogger();
  const limiter = new MemoryRateLimiter();
  const sseConnections = new ConnectionLimiter(config);
  const app = testApp({
    config,
    ...memoryStores(config),
    sync: sync ?? new InMemorySyncBroker({ logger: silentLogger }),
    logger,
    rateLimiters: { memory: limiter, open: limiter },
    sseConnections,
    sseSlots,
    takeovers,
  });
  return { app, config, lines, limiter, sseConnections };
}

type TestApp = ReturnType<typeof setup>['app'];

const path = (procedure: string) => `${TRPC_ENDPOINT}/${procedure}`;
const NATIVE = { [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };

function post(input: unknown, { ip = '1.1.1.1', headers = {} }: { ip?: string; headers?: Record<string, string> } = {}) {
  return {
    method: 'POST',
    // 브라우저처럼 Origin을 싣는다 — 쿠키 요청 CSRF 검사(B)를 통과하는 기본값
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', 'X-Forwarded-For': ip, ...headers },
    body: JSON.stringify(input),
  };
}

async function data(res: Response): Promise<Record<string, unknown>> {
  const body = (await res.json()) as { result: { data: Record<string, unknown> } };
  return body.result.data;
}

async function nativeSignup(app: TestApp, { email = EMAIL, ip = '9.9.9.9' } = {}) {
  const res = await app.request(
    path('auth.signup'),
    post({ email, password: PASSWORD, name: '테스터' }, { ip, headers: NATIVE }),
  );
  expect(res.status).toBe(200);
  const body = await data(res);
  return { accessToken: String(body.accessToken), refreshToken: String(body.refreshToken), user: body.user as { id: string } };
}

function login(app: TestApp, { ip = '1.1.1.1', email = EMAIL, password = 'wrong-password' } = {}) {
  return app.request(path('auth.login'), post({ email, password }, { ip }));
}

describe('auth.login 레이트 리밋', () => {
  it('IP당 20회/분: 21번째 시도는 429 + Retry-After(초)', async () => {
    const { app } = setup();
    for (let i = 0; i < 20; i++) {
      // 이메일 한도(10)에 먼저 걸리지 않게 이메일을 바꿔 가며 시도
      const res = await login(app, { email: `user${i}@tooday.app` });
      expect(res.status).toBe(401);
    }
    const res = await login(app, { email: 'user-x@tooday.app' });
    expect(res.status).toBe(429);
    const retryAfter = Number(res.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    const body = (await res.json()) as { error: { data: { code: string } } };
    expect(body.error.data.code).toBe('TOO_MANY_REQUESTS');
    // 다른 IP는 영향 없음
    expect((await login(app, { ip: '2.2.2.2', email: 'user-y@tooday.app' })).status).toBe(401);
  });

  it('(이메일, IP) 쌍 10회/15분: 같은 IP의 11번째는 429, 다른 IP의 피해자는 잠기지 않는다', async () => {
    const { app } = setup();
    await nativeSignup(app, { email: EMAIL, ip: '9.9.9.9' });
    for (let i = 0; i < 10; i++) {
      expect((await login(app, { ip: '1.1.1.1' })).status).toBe(401);
    }
    const blocked = await login(app, { ip: '1.1.1.1', email: `  ${EMAIL.toUpperCase()} ` });
    expect(blocked.status).toBe(429);
    const retryAfter = Number(blocked.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(60);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
    // 공격자가 10번을 써도 피해자 본인 IP에서는 통과한다
    const victim = await login(app, { ip: '2.2.2.2', password: PASSWORD });
    expect(victim.status).toBe(200);
  });

  it('이메일 단독 한도(100/15분): 여러 IP로 나눠도 전체를 합쳐 넘으면 429', async () => {
    const { app } = setup({
      rateLimits: {
        loginEmailIp: { limit: 1000, windowMs: 15 * 60 * 1000 },
        loginEmail: { limit: 5, windowMs: 15 * 60 * 1000 },
        loginIp: { limit: 1000, windowMs: 60 * 1000 },
      },
    });
    for (let i = 0; i < 5; i++) {
      expect((await login(app, { ip: `10.0.0.${i}` })).status).toBe(401);
    }
    const res = await login(app, { ip: '10.0.0.99' });
    expect(res.status).toBe(429);
  });

  it('한도에 걸린 시도는 비밀번호가 맞아도 429 — 검증(argon2)에 닿기 전에 막는다', async () => {
    const { app } = setup({ rateLimits: { loginEmailIp: { limit: 1, windowMs: 60_000 } } });
    await nativeSignup(app);
    expect((await login(app)).status).toBe(401);
    expect((await login(app, { password: PASSWORD })).status).toBe(429);
  });

  it('IPv6는 /64 단위로 묶여, 같은 프리픽스의 다른 주소가 한도를 공유한다', async () => {
    const { app } = setup({ rateLimits: { loginIp: { limit: 2, windowMs: 60_000 } } });
    expect((await login(app, { ip: '2001:db8:aaaa:bbbb::1', email: 'a@tooday.app' })).status).toBe(401);
    expect((await login(app, { ip: '2001:db8:aaaa:bbbb:cccc::2', email: 'b@tooday.app' })).status).toBe(401);
    const third = await login(app, { ip: '2001:db8:aaaa:bbbb::ffff', email: 'c@tooday.app' });
    expect(third.status).toBe(429);
    // 다른 /64는 영향 없음
    expect((await login(app, { ip: '2001:db8:aaaa:cccc::1', email: 'd@tooday.app' })).status).toBe(401);
    // IPv4-mapped는 IPv4 키와 같다
    expect((await login(app, { ip: '::ffff:198.51.100.1', email: 'e@tooday.app' })).status).toBe(401);
    expect((await login(app, { ip: '198.51.100.1', email: 'f@tooday.app' })).status).toBe(401);
    expect((await login(app, { ip: '::ffff:c633:6401', email: 'g@tooday.app' })).status).toBe(429);
  });

  it('이메일 한도 키는 원문 이메일이 아니라 HMAC 해시로 저장되고, 쌍 키는 /64 IP를 쓴다', async () => {
    const { app, limiter } = setup();
    await login(app, { ip: '2001:db8:aaaa:bbbb::1' });
    const keys = limiter.keys();
    expect(keys.some((key) => key.includes(EMAIL) || key.toLowerCase().includes('abuse-test'))).toBe(false);
    const emailHash = createEmailHasher({ emailHashSecret: EMAIL_HASH_SECRET })(EMAIL);
    expect(emailHash).not.toBe(createEmailHasher({ emailHashSecret: JWT_SECRET })(EMAIL));
    expect(keys).toContain(`loginEmail:${emailHash}`);
    expect(keys).toContain(`loginEmailIp:${emailHash}:2001:db8:aaaa:bbbb::/64`);
  });

  it('보안 로그의 ip는 /64로 묶지 않은 원래 주소다', async () => {
    const { app, lines } = setup();
    const rawIp = '2001:db8:aaaa:bbbb::1';
    await login(app, { ip: rawIp });
    const failed = lines.find((l) => l.message === 'auth_login_failed');
    expect(failed?.fields).toMatchObject({ ip: rawIp });
    expect(JSON.stringify(failed)).not.toContain('2001:db8:aaaa:bbbb::/64');
  });
});

describe('auth.signup·refresh 레이트 리밋', () => {
  it('가입은 IP당 5회/시간: 6번째는 429 + Retry-After', async () => {
    const { app } = setup();
    for (let i = 0; i < 5; i++) {
      const res = await app.request(path('auth.signup'), post({ email: `s${i}@tooday.app`, password: PASSWORD, name: 'n' }));
      expect(res.status).toBe(200);
    }
    const res = await app.request(path('auth.signup'), post({ email: 's6@tooday.app', password: PASSWORD, name: 'n' }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(60);
  });

  it('가입 키로 이어 가는 가입도 같은 한도를 센다 (T280)', async () => {
    const { app } = setup();
    const input = { email: EMAIL, password: PASSWORD, name: 'n', signupKey: crypto.randomUUID() };
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await app.request(path('auth.signup'), post(input))).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('리프레시는 IP당 60회/분: 61번째는 429', async () => {
    const { app } = setup();
    for (let i = 0; i < 60; i++) {
      expect((await app.request(path('auth.refresh'), post({}))).status).toBe(401);
    }
    const res = await app.request(path('auth.refresh'), post({}));
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).not.toBeNull();
  });
});

describe('그 외 tRPC 전역 한도', () => {
  it('익명은 IP당 한도(기본 300/분)를 넘으면 429', async () => {
    const { app } = setup({ rateLimits: { trpcAnon: { limit: 3, windowMs: 60_000 } } });
    for (let i = 0; i < 3; i++) {
      expect((await app.request(path('task.snapshot'), { headers: { 'X-Forwarded-For': '3.3.3.3' } })).status).toBe(401);
    }
    const res = await app.request(path('task.snapshot'), { headers: { 'X-Forwarded-For': '3.3.3.3' } });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).not.toBeNull();
  });

  it('익명 IP 한도는 pub.*·auth.getCurrentUser에 걸지 않는다 (SSR이 서버 IP 하나로 부름)', async () => {
    const { app } = setup({ rateLimits: { trpcAnon: { limit: 1, windowMs: 60_000 } } });
    for (let i = 0; i < 5; i++) {
      const headers = { 'X-Forwarded-For': '4.4.4.4' };
      expect((await app.request(path('auth.getCurrentUser'), { headers })).status).toBe(200);
      expect((await app.request(path('pub.appConfig'), { headers })).status).toBe(200);
    }
  });

  it('인증 사용자는 userId당 한도(기본 600/분) — IP를 바꿔도 같이 센다', async () => {
    const { app } = setup({ rateLimits: { trpcUser: { limit: 2, windowMs: 60_000 } } });
    const { accessToken } = await nativeSignup(app);
    const auth = (ip: string) => ({ headers: { Authorization: `Bearer ${accessToken}`, 'X-Forwarded-For': ip } });
    expect((await app.request(path('auth.getCurrentUser'), auth('5.5.5.1'))).status).toBe(200);
    expect((await app.request(path('auth.getCurrentUser'), auth('5.5.5.2'))).status).toBe(200);
    expect((await app.request(path('auth.getCurrentUser'), auth('5.5.5.3'))).status).toBe(429);
  });

  it('비밀번호 재확인 한도에 걸리면 누구였는지 남는다', async () => {
    const { app, lines } = setup({ rateLimits: { reauthUser: { limit: 1, windowMs: 60_000 } } });
    const { accessToken, user } = await nativeSignup(app);
    const attempt = () =>
      app.request(
        path('auth.deleteAccount'),
        post({ password: 'wrong-password' }, { headers: { Authorization: `Bearer ${accessToken}` } }),
      );
    expect((await attempt()).status).toBe(403);
    expect((await attempt()).status).toBe(429);
    expect(lines.filter(({ message }) => message === 'rate_limited').map(({ fields }) => fields)).toEqual([
      expect.objectContaining({ rule: 'reauthUser', path: 'auth.deleteAccount', userId: user.id }),
    ]);
  });
});

describe('세션을 확인하지 않는 로그아웃의 한도 (T307)', () => {
  const ONE_IP = '6.6.6.6';
  const logout = (accessToken: string) => post({}, { ip: ONE_IP, headers: { Authorization: `Bearer ${accessToken}` } });
  const signup = async (app: TestApp, email: string) =>
    data(await app.request(path('auth.signup'), post({ email, password: PASSWORD, name: 'n' }, { headers: NATIVE }))) as Promise<{
      accessToken: string;
      refreshToken: string;
      user: { id: string };
    }>;

  it.each([
    { by: '헤더', carry: (_config: BffConfig, token: string) => ({ Authorization: `Bearer ${token}` }) },
    { by: '쿠키', carry: (config: BffConfig, token: string) => ({ Cookie: `${config.accessCookieName}=${token}` }) },
  ])('같은 IP의 익명 요청이나 다른 사람이 한도를 다 써도 로그아웃된다: 토큰은 $by', async ({ carry }) => {
    const { app, config } = setup({ rateLimits: { trpcAnon: { limit: 1, windowMs: 60_000 } } });
    const one = await signup(app, 'one@tooday.app');
    const two = await signup(app, 'two@tooday.app');
    const anonymous = { headers: { 'X-Forwarded-For': ONE_IP } };
    expect((await app.request(path('task.snapshot'), anonymous)).status).toBe(401);
    expect((await app.request(path('task.snapshot'), anonymous)).status).toBe(429);
    const logoutWith = (token: string) =>
      app.request(path('auth.logout'), post({}, { ip: ONE_IP, headers: carry(config, token) }));
    expect((await logoutWith(one.accessToken)).status).toBe(200);
    expect((await logoutWith(one.accessToken)).status).toBe(429);
    expect((await logoutWith(two.accessToken)).status).toBe(200);
  });

  it.each([
    { how: '서명이 틀린', forge: (token: string) => `${token.slice(0, -4)}AAAA` },
    { how: '만료된', forge: (_token: string, expired: string) => expired },
  ])('$how 토큰은 IP로 센다', async ({ forge }) => {
    const { app, config } = setup({ rateLimits: { trpcAnon: { limit: 1, windowMs: 60_000 } } });
    const { accessToken, user } = await signup(app, EMAIL);
    const expired = await createAccessTokenService({ ...config, accessTtlMs: -60_000 }).sign({
      userId: user.id,
      sessionId: 's',
    });
    expect((await app.request(path('auth.logout'), logout(forge(accessToken, expired)))).status).toBe(200);
    expect((await app.request(path('auth.logout'), post({}, { ip: ONE_IP }))).status).toBe(429);
  });

  it('폐기된 토큰으로 한도를 다 써도 그 사용자의 다른 요청은 막히지 않고, 누구의 한도였는지 남는다', async () => {
    const { app, lines } = setup({
      rateLimits: { trpcAnon: { limit: 1, windowMs: 60_000 }, trpcUser: { limit: 1, windowMs: 60_000 } },
    });
    const { accessToken, refreshToken, user } = await signup(app, EMAIL);
    const revoked = { Authorization: `Bearer ${accessToken}` };
    expect((await app.request(path('auth.logout'), post({ refreshToken }, { headers: revoked }))).status).toBe(200);
    expect((await app.request(path('auth.logout'), post({}, { headers: revoked }))).status).toBe(429);
    expect(lines.filter(({ message }) => message === 'rate_limited').map(({ fields }) => fields)).toEqual([
      expect.objectContaining({ rule: 'trpcAnon', path: 'auth.logout', userId: user.id }),
    ]);

    const back = await data(
      await app.request(path('auth.login'), post({ email: EMAIL, password: PASSWORD }, { headers: NATIVE })),
    );
    const read = () => app.request(path('task.projects'), { headers: { Authorization: `Bearer ${back.accessToken}` } });
    expect((await read()).status).toBe(200);
    expect((await read()).status).toBe(429);
    expect(lines.filter(({ message }) => message === 'rate_limited').at(-1)?.fields).toMatchObject({
      rule: 'trpcUser',
      userId: user.id,
    });
  });
});

describe('토큰 응답 분기 (스펙 v1.2)', () => {
  it('웹(헤더 없음) login·signup은 본문에 user만, 토큰은 쿠키로만', async () => {
    const { app } = setup();
    const signup = await app.request(path('auth.signup'), post({ email: EMAIL, password: PASSWORD, name: '웹' }));
    const signupBody = await data(signup);
    expect(Object.keys(signupBody)).toEqual(['user']);
    expect(signup.headers.getSetCookie().join('\n')).toContain('tooday_refresh=');

    const res = await login(app, { password: PASSWORD });
    const body = await data(res);
    expect(Object.keys(body)).toEqual(['user']);
    const cookies = res.headers.getSetCookie().join('\n');
    expect(cookies).toContain('tooday_access=');
    expect(cookies).toContain('tooday_refresh=');
  });

  it('네이티브(X-Client: native)는 본문에도 토큰 쌍을 받는다', async () => {
    const { app } = setup();
    const { accessToken, refreshToken } = await nativeSignup(app);
    expect(accessToken.split('.')).toHaveLength(3);
    expect(refreshToken.length).toBeGreaterThan(20);
    const res = await app.request(path('auth.login'), post({ email: EMAIL, password: PASSWORD }, { headers: NATIVE }));
    expect(Object.keys(await data(res)).sort()).toEqual(['accessToken', 'refreshToken', 'user']);
  });

  it('웹 refresh는 { ok: true }만, 네이티브 refresh는 새 토큰 쌍도', async () => {
    const { app, config } = setup();
    const { refreshToken } = await nativeSignup(app);
    const web = await app.request(
      path('auth.refresh'),
      post({}, { headers: { Cookie: `${config.refreshCookieName}=${refreshToken}` } }),
    );
    expect(web.status).toBe(200);
    expect(await data(web)).toEqual({ ok: true });
    const rotatedCookie = web.headers.getSetCookie().find((c) => c.startsWith(`${config.refreshCookieName}=`)) ?? '';
    const rotated = rotatedCookie.split(';')[0]?.split('=')[1] ?? '';

    const native = await app.request(path('auth.refresh'), post({ refreshToken: rotated }, { headers: NATIVE }));
    expect(native.status).toBe(200);
    const nativeBody = await data(native);
    expect(nativeBody.ok).toBe(true);
    expect(typeof nativeBody.accessToken).toBe('string');
    expect(typeof nativeBody.refreshToken).toBe('string');
  });
});

describe('입력 상한 (auth.ts)', () => {
  it('가입 비밀번호는 128자까지, 129자는 400', async () => {
    const { app } = setup();
    const ok = await app.request(path('auth.signup'), post({ email: 'len@tooday.app', password: 'a'.repeat(128), name: 'n' }));
    expect(ok.status).toBe(200);
    const tooLong = await app.request(
      path('auth.signup'),
      post({ email: 'len2@tooday.app', password: 'a'.repeat(129), name: 'n' }),
    );
    expect(tooLong.status).toBe(400);
  });

  it('로그인은 1024자까지 받아 기존 장문 비밀번호 사용자를 잠그지 않고, 1025자는 400', async () => {
    const { app } = setup();
    await nativeSignup(app, { email: 'len-login@tooday.app' });
    // 129자는 가입 상한을 넘지만 로그인 스키마는 통과한다 — 사용자를 못 찾거나 비밀번호가 틀려 401
    const longExisting = await app.request(
      path('auth.login'),
      post({ email: 'len-login@tooday.app', password: 'a'.repeat(129) }),
    );
    expect(longExisting.status).toBe(401);
    const atLimit = await app.request(path('auth.login'), post({ email: 'len-login@tooday.app', password: 'a'.repeat(1024) }));
    expect(atLimit.status).toBe(401);
    const over = await app.request(path('auth.login'), post({ email: 'len-login@tooday.app', password: 'a'.repeat(1025) }));
    expect(over.status).toBe(400);
  });

  it('refresh·logout의 refreshToken은 256자까지, 257자는 400', async () => {
    const { app } = setup();
    const { refreshToken } = await nativeSignup(app);
    expect((await app.request(path('auth.refresh'), post({ refreshToken: 'r'.repeat(256) }, { headers: NATIVE }))).status).toBe(
      401,
    );
    expect((await app.request(path('auth.refresh'), post({ refreshToken: 'r'.repeat(257) }, { headers: NATIVE }))).status).toBe(
      400,
    );
    expect((await app.request(path('auth.logout'), post({ refreshToken: 'r'.repeat(256) }))).status).toBe(200);
    expect((await app.request(path('auth.logout'), post({ refreshToken: 'r'.repeat(257) }))).status).toBe(400);
    expect((await app.request(path('auth.logout'), post({ refreshToken }))).status).toBe(200);
  });

  it('이메일 254자 초과·이름 50자 초과는 400', async () => {
    const { app } = setup();
    const longEmail = `${'a'.repeat(64)}@${'b'.repeat(186)}.app`; // 255자
    expect(longEmail.length).toBe(255);
    expect((await app.request(path('auth.signup'), post({ email: longEmail, password: PASSWORD, name: 'n' }))).status).toBe(400);
    expect(
      (await app.request(path('auth.signup'), post({ email: 'name@tooday.app', password: PASSWORD, name: 'ㄱ'.repeat(51) })))
        .status,
    ).toBe(400);
    expect(
      (await app.request(path('auth.signup'), post({ email: 'name@tooday.app', password: PASSWORD, name: 'ㄱ'.repeat(50) })))
        .status,
    ).toBe(200);
  });
});

describe('auth.logout — Bearer(네이티브) 폐기', () => {
  it('쿠키 없이 body의 refreshToken으로 서버 세션을 폐기한다 — 액세스 토큰 없이도', async () => {
    const { app } = setup();
    const { accessToken, refreshToken } = await nativeSignup(app);
    const res = await app.request(path('auth.logout'), post({ refreshToken }, { headers: NATIVE }));
    expect(res.status).toBe(200);
    expect(await data(res)).toEqual({ ok: true });
    // 리프레시 회전 불가 + 기존 액세스도 세션 라이브니스로 즉시 401
    expect((await app.request(path('auth.refresh'), post({ refreshToken }, { headers: NATIVE }))).status).toBe(401);
    expect((await app.request(path('auth.getCurrentUser'), { headers: { Authorization: `Bearer ${accessToken}` } })).status).toBe(
      401,
    );
  });

  it('폐기할 토큰이 없으면 쿠키만 지우고 ok: true', async () => {
    const { app } = setup();
    const res = await app.request(path('auth.logout'), post({}));
    expect(res.status).toBe(200);
    expect(await data(res)).toEqual({ ok: true });
    expect(res.headers.getSetCookie().length).toBeGreaterThan(0);
  });

  it('body를 생략해도, 빈 객체({})여도 200 — 캐시된 옛 웹 화면도 400이 나지 않는다', async () => {
    const { app, config } = setup();
    const { refreshToken } = await nativeSignup(app);
    const omitted = await app.request(path('auth.logout'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000' },
    });
    expect(omitted.status).toBe(200);
    expect(await data(omitted)).toEqual({ ok: true });

    // 쿠키로 세션을 폐기하는 경로도 {} 로 동작한다
    const empty = await app.request(
      path('auth.logout'),
      post({}, { headers: { Cookie: `${config.refreshCookieName}=${refreshToken}` } }),
    );
    expect(empty.status).toBe(200);
    expect(await data(empty)).toEqual({ ok: true });
    expect((await app.request(path('auth.refresh'), post({ refreshToken }, { headers: NATIVE }))).status).toBe(401);
  });
});

describe('SSE 동시 연결 상한·최대 수명', () => {
  const sse = (app: TestApp, token: string, query = '') =>
    app.request(`${SYNC_EVENTS_PATH}${query}`, { headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': '7.7.7.7' } });

  it('사용자당 5개까지, 6번째부터는 변경 신호 한 번과 30~55초에서 고른 재접속 대기를 받고 닫힌다. 하나를 끊으면(abort) 다시 붙을 수 있다 (T405)', async () => {
    const { app } = setup();
    const { accessToken } = await nativeSignup(app);
    const open: Response[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await sse(app, accessToken);
      expect(res.status).toBe(200);
      open.push(res);
    }
    const waits: (number | null)[] = [];
    for (let count = 0; count < 20; count += 1) {
      const over = await sse(app, accessToken);
      expect(over.status).toBe(200);
      expect(over.headers.get('content-type')).toBe('text/event-stream');
      waits.push(signalledRetryMs(await over.text()));
    }
    expect(waits.filter((wait) => wait !== null && wait >= 30_000 && wait < 55_000)).toHaveLength(20);
    expect(new Set(waits).size).toBeGreaterThan(1);

    await open[0]?.body?.cancel(); // 클라이언트 끊김
    await Bun.sleep(10);
    const again = await sse(app, accessToken);
    expect(again.status).toBe(200);
    open.push(again);
    for (const res of open.slice(1)) await res.body?.cancel();
  });

  it('Pod의 자리가 다 차면 다른 사용자의 연결은 변경 신호 한 번과 다시 올 때를 받고 닫히고, 자리가 나면 열린다 (T399)', async () => {
    const { app, lines } = setup({ overrides: { sseMaxConnections: 1 } });
    const seated = await nativeSignup(app);
    const other = await nativeSignup(app, { email: 'someone-else@tooday.app' });
    const stream = await sse(app, seated.accessToken);
    const waits: (number | null)[] = [];
    for (let count = 0; count < 20; count += 1) {
      waits.push(signalledRetryMs(await (await sse(app, other.accessToken)).text()));
    }
    expect(waits.filter((wait) => wait !== null && wait >= 30_000 && wait < 55_000)).toHaveLength(20);
    expect(new Set(waits).size).toBeGreaterThan(1);
    expect(lines.filter(({ message }) => message === 'rate_limited')).toEqual([]);
    expect(lines.filter(({ message }) => message === 'sse_capacity_reached')).toEqual([
      { level: 'warn', message: 'sse_capacity_reached', fields: { maxConnections: 1, suppressed: 0 } },
    ]);

    await stream.body?.cancel();
    await Bun.sleep(10);
    const opened = await sse(app, other.accessToken);
    const reader = opened.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toStartWith('event: change');
    expect(await Promise.race([reader?.read(), Bun.sleep(50).then(() => 'still open')])).toBe('still open');
    await reader?.cancel();
  });

  it('자리가 다 차도 같은 연결 id로 다시 붙으면 앞의 스트림을 닫고 그 자리를 이어받는다 (T382)', async () => {
    const { app, sseConnections } = setup({ overrides: { sseMaxConnectionsPerUser: 2 } });
    const { accessToken, user } = await nativeSignup(app);
    const tab = `?${SYNC_CONNECTION_PARAM}=${crypto.randomUUID()}`;
    const before = await sse(app, accessToken, tab);
    const other = await sse(app, accessToken, `?${SYNC_CONNECTION_PARAM}=${crypto.randomUUID()}`);
    const after = await sse(app, accessToken, tab);
    expect(await before.text()).toStartWith('event: change');
    expect(sseConnections.count(user.id)).toBe(2);
    expect(signalledRetryMs(await (await sse(app, accessToken)).text())).toBeWithin(30_000, 55_000);

    const someoneElse = await nativeSignup(app, { email: 'someone-else@tooday.app' });
    const sameIdOfAnother = await sse(app, someoneElse.accessToken, tab);
    expect(sseConnections.count(user.id)).toBe(2);
    for (const { body } of [other, after, sameIdOfAnother]) await body?.cancel();
  });

  it.each(['', `?${SYNC_CONNECTION_PARAM}=`, `?${SYNC_CONNECTION_PARAM}=tab`])(
    '연결 id를 밝히지 않았거나 UUID가 아니면 저마다 다른 연결로 센다: "%s"',
    async (query) => {
      const { app, sseConnections } = setup();
      const { accessToken, user } = await nativeSignup(app);
      const open = [await sse(app, accessToken, query), await sse(app, accessToken, query)];
      expect(sseConnections.count(user.id)).toBe(2);
      for (const { body } of open) await body?.cancel();
    },
  );

  it('처리하기 전에 이미 끊긴 요청은 같은 연결 id의 산 스트림에서 자리를 뺏지 않는다 (T382)', async () => {
    const sync = new InMemorySyncBroker({ logger: silentLogger });
    const { app, sseConnections } = setup({ sync });
    const { accessToken, user } = await nativeSignup(app);
    const address = `${SYNC_EVENTS_PATH}?${SYNC_CONNECTION_PARAM}=${crypto.randomUUID()}`;
    const headers = { Authorization: `Bearer ${accessToken}` };
    const live = (await app.request(address, { headers })).body?.pipeThrough(new TextDecoderStream()).getReader();
    expect((await live?.read())?.value).toStartWith('event: change');
    const late = await app.request(address, { headers, signal: AbortSignal.abort() });
    expect(await late.text()).toBe('');
    expect(sseConnections.count(user.id)).toBe(1);
    sync.notify(user.id);
    expect((await live?.read())?.value).toStartWith('event: change');
    await live?.cancel();
  });

  it('스트림 내부 에러로 끝나도 카운트가 반환된다', async () => {
    const throwingBroker: SyncBroker = {
      subscribe: () => {
        throw new Error('broker down');
      },
      notify: () => {},
    };
    const { app, lines } = setup({ sync: throwingBroker });
    const { accessToken } = await nativeSignup(app);
    // 상한(5)보다 많이 열어도 매번 200 — 에러로 끝난 연결의 카운트가 새지 않는다
    for (let i = 0; i < 10; i++) {
      const res = await sse(app, accessToken);
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain('broker down'); // 내부 메시지는 클라이언트로 안 나간다
    }
    const streamErrors = lines.filter((l) => l.message === 'sse_stream_error');
    expect(streamErrors).toHaveLength(10);
    for (const line of streamErrors)
      expect(line).toEqual({ level: 'error', message: 'sse_stream_error', fields: { message: 'broker down' } });
  });

  it('최대 수명이 지나면 서버가 닫고, 카운트가 반환된다', async () => {
    const { app } = setup({ overrides: { sseMaxLifetimeMs: 30, sseMaxConnectionsPerUser: 1 } });
    const { accessToken } = await nativeSignup(app);
    const first = await sse(app, accessToken);
    expect(first.status).toBe(200);
    expect(await first.text()).toContain('event: change'); // 30ms 뒤 서버가 스트림을 끝낸다
    const second = await sse(app, accessToken);
    expect(second.status).toBe(200);
    await second.text();
  });

  it('closeAllForUser는 이 인스턴스의 열린 SSE를 끊고 카운트를 되돌려 다시 붙을 수 있게 한다', async () => {
    const { app, sseConnections } = setup({ overrides: { sseMaxConnectionsPerUser: 2 } });
    const { accessToken, user } = await nativeSignup(app);
    const first = await sse(app, accessToken);
    const second = await sse(app, accessToken);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(signalledRetryMs(await (await sse(app, accessToken)).text())).toBeWithin(30_000, 55_000);
    expect(sseConnections.count(user.id)).toBe(2);

    expect(sseConnections.closeAllForUser(user.id)).toBe(2);
    expect(sseConnections.count(user.id)).toBe(0);
    // abort가 스트림을 깨운 뒤 본문이 끝나길 기다리되, 멈추면 클라이언트가 직접 취소한다
    await Bun.sleep(20);
    await first.body?.cancel();
    await second.body?.cancel();

    const again = await sse(app, accessToken);
    expect(again.status).toBe(200);
    await again.body?.cancel();
  });

  it('합계 상한 저장소가 실패하면 경고를 남기고 이 인스턴스 상한만으로 연결을 받는다', async () => {
    const brokenSlots: SseSlotStore = {
      acquire: () => Promise.reject(new Error('slots down')),
      renew: async () => true,
      release: async () => {},
    };
    const { app, lines, sseConnections } = setup({ sseSlots: brokenSlots });
    const { accessToken, user } = await nativeSignup(app);
    const res = await sse(app, accessToken);
    expect(res.status).toBe(200);
    expect(sseConnections.count(user.id)).toBe(1);
    expect(lines.filter((l) => l.message === 'sse_slot_backend_error')).toEqual([
      { level: 'warn', message: 'sse_slot_backend_error', fields: { message: 'slots down' } },
    ]);
    await res.body?.cancel();
  });

  it('모든 인스턴스 합계 상한에 걸리면 잡았던 이 인스턴스의 연결 수를 돌려주고, 그사이 이어받은 앞의 자리는 알리며, 30~55초에서 고른 재접속 대기를 준다', async () => {
    const fullSlots: SseSlotStore = {
      acquire: async () => ({ held: false, takenOverLeaseIds: ['before'] }),
      renew: async () => true,
      release: async () => {},
    };
    const takeovers = new InMemorySyncBroker({ logger: silentLogger });
    const taken: TakenSeat[] = [];
    takeovers.onSeatTaken((seat) => taken.push(seat));
    const { app, lines, sseConnections } = setup({ sseSlots: fullSlots, takeovers, overrides: { sseMaxConnections: 1 } });
    const { accessToken, user } = await nativeSignup(app);
    const waits = [signalledRetryMs(await (await sse(app, accessToken)).text())];
    expect(sseConnections.count(user.id)).toBe(0);
    expect(sseConnections.isFull).toBe(false);
    expect(taken).toEqual([{ userId: user.id, leaseId: 'before' }]);
    const event = lines.find((l) => l.message === 'rate_limited');
    expect(event?.fields).toMatchObject({ rule: 'sseConnections', path: SYNC_EVENTS_PATH, scope: 'global' });

    for (let count = 1; count < 20; count += 1) {
      waits.push(signalledRetryMs(await (await sse(app, accessToken)).text()));
    }
    expect(waits.filter((wait) => wait !== null && wait >= 30_000 && wait < 55_000)).toHaveLength(20);
    expect(new Set(waits).size).toBeGreaterThan(1);
  });

  describe('구독과 두 자리의 짝 (T270)', () => {
    const PING_INTERVAL_MS = 25_000;

    function recordingStores({ acquire = async () => true }: { acquire?: () => Promise<boolean> } = {}) {
      const calls: string[] = [];
      const slotOwners = new Set<string>();
      const record = (name: string, slot: SseSlot) => {
        calls.push(name);
        slotOwners.add(JSON.stringify(slot));
      };
      const sseSlots: SseSlotStore = {
        acquire: async (slot) => {
          record('acquire', slot);
          return { held: await acquire(), takenOverLeaseIds: [] };
        },
        renew: async (slot) => {
          record('renew', slot);
          return true;
        },
        release: async (slot) => record('release', slot),
      };
      const broker = new InMemorySyncBroker({ logger: silentLogger });
      const sync: SyncBroker = {
        subscribe: (userId, listener) => {
          calls.push('subscribe');
          const unsubscribe = broker.subscribe(userId, listener);
          return () => {
            calls.push('unsubscribe');
            unsubscribe();
          };
        },
        notify: (userId) => broker.notify(userId),
      };
      return { calls, slotOwners, sseSlots, sync };
    }

    async function settle(): Promise<void> {
      for (let turn = 0; turn < 200; turn += 1) await Promise.resolve();
    }

    async function advance(ms: number): Promise<void> {
      jest.advanceTimersByTime(ms);
      await settle();
    }

    async function openStream(options: Parameters<typeof setup>[0]) {
      const context = setup(options);
      const { accessToken, refreshToken, user } = await nativeSignup(context.app);
      const { body } = await sse(context.app, accessToken);
      if (!body) throw new Error('SSE 본문이 없다');
      const reader = body.getReader();
      const received = { text: '', closed: false };
      const readAll = async () => {
        const decoder = new TextDecoder();
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          received.text += decoder.decode(chunk.value, { stream: true });
        }
        received.closed = true;
      };
      const reading = readAll();
      await settle();
      expect(received.text).toStartWith('event: change');
      expect(context.sseConnections.count(user.id)).toBe(1);
      return { ...context, accessToken, refreshToken, userId: user.id, reader, received, reading };
    }

    type OpenStream = Awaited<ReturnType<typeof openStream>>;

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it.each([
      ['클라이언트가 끊는다', {}, ({ reader }: OpenStream) => reader.cancel()],
      ['최대 수명이 지난다', { sseMaxLifetimeMs: 1_000 }, () => advance(1_000)],
      [
        '서버가 사용자의 연결을 모두 끊는다',
        {},
        ({ sseConnections, userId }: OpenStream) => sseConnections.closeAllForUser(userId),
      ],
      [
        '핑 차례에 세션이 폐기돼 있다',
        {},
        async ({ app, refreshToken }: OpenStream) => {
          await app.request(path('auth.logout'), post({ refreshToken }, { headers: NATIVE }));
          await advance(PING_INTERVAL_MS);
        },
      ],
    ])('어떻게 끝나도 구독과 두 자리를 한 번씩만 놓는다: %s', async (_name, overrides, end) => {
      const { calls, slotOwners, ...stores } = recordingStores();
      const stream = await openStream({ ...stores, overrides: { sseMaxConnections: 1, ...overrides } });
      expect(stream.sseConnections.isFull).toBe(true);
      await end(stream);
      await settle();
      expect(calls).toEqual(['acquire', 'subscribe', 'unsubscribe', 'release']);
      expect(stream.sseConnections.count(stream.userId)).toBe(0);
      expect(stream.sseConnections.isFull).toBe(false);
      expect(stream.received.closed).toBe(true);

      await advance(PING_INTERVAL_MS);
      expect(calls).toEqual(['acquire', 'subscribe', 'unsubscribe', 'release']);
      expect(slotOwners.size).toBe(1);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('받는 쪽이 읽지 않아도 최대 수명이 지나면 구독과 두 자리를 한 번씩 놓는다 (T401)', async () => {
      const { calls, sseSlots, sync } = recordingStores();
      const { app, sseConnections } = setup({
        sseSlots,
        sync,
        overrides: { sseMaxConnections: 1, sseMaxLifetimeMs: 4 * PING_INTERVAL_MS },
      });
      const { accessToken, user } = await nativeSignup(app);
      const unread = await sse(app, accessToken);
      await settle();
      expect(sseConnections.count(user.id)).toBe(1);
      for (let ping = 0; ping < 4; ping += 1) await advance(PING_INTERVAL_MS);
      expect(sseConnections.count(user.id)).toBe(0);
      expect(sseConnections.isFull).toBe(false);
      expect(calls.filter((call) => call !== 'renew')).toEqual(['acquire', 'subscribe', 'unsubscribe', 'release']);
      expect(unread.bodyUsed).toBe(false);
      await advance(PING_INTERVAL_MS);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('HEAD는 GET과 같은 상태와 머리글로 답하고, 구독하거나 자리를 잡지 않는다 (T401)', async () => {
      const { calls, ...stores } = recordingStores();
      const { app, sseConnections } = setup(stores);
      const { accessToken, user } = await nativeSignup(app);
      const headers = { Authorization: `Bearer ${accessToken}` };
      const head = await app.request(SYNC_EVENTS_PATH, { method: 'HEAD', headers });
      await settle();
      expect(calls).toEqual([]);
      expect(sseConnections.count(user.id)).toBe(0);
      const got = await app.request(SYNC_EVENTS_PATH, { headers });
      expect(head.status).toBe(got.status);
      expect([...head.headers]).toEqual([...got.headers]);
      expect(head.body).toBeNull();
      await got.body?.cancel();
    });

    it('Pod의 자리가 다 차면 공유 자리를 잡지 않는다 (T399)', async () => {
      const { calls, ...stores } = recordingStores();
      const { app, reader } = await openStream({ ...stores, overrides: { sseMaxConnections: 1 } });
      const other = await nativeSignup(app, { email: 'someone-else@tooday.app' });
      expect(await (await sse(app, other.accessToken)).text()).toStartWith('event: change');
      expect(calls).toEqual(['acquire', 'subscribe']);
      await reader.cancel();
    });

    it('구독에 실패해도 두 자리를 한 번씩 놓는다', async () => {
      const { calls, sseSlots } = recordingStores();
      const sync: SyncBroker = {
        subscribe: () => {
          throw new Error('broker down');
        },
        notify: () => {},
      };
      const { app, sseConnections } = setup({ sseSlots, sync, overrides: { sseMaxConnections: 1 } });
      const { accessToken, user } = await nativeSignup(app);
      expect(await (await sse(app, accessToken)).text()).toBe('');
      expect(calls).toEqual(['acquire', 'release']);
      expect(sseConnections.count(user.id)).toBe(0);
      expect(sseConnections.isFull).toBe(false);
    });

    it('공유 자리 저장소가 없어도 서버가 끊으면 구독과 이 인스턴스의 자리를 놓고 스트림을 닫는다', async () => {
      const { calls, sync } = recordingStores();
      const { sseConnections, userId, received } = await openStream({ sync });
      expect(sseConnections.closeAllForUser(userId)).toBe(1);
      await settle();
      expect(received.closed).toBe(true);
      expect(calls).toEqual(['subscribe', 'unsubscribe']);
      expect(sseConnections.count(userId)).toBe(0);
    });

    it('핑마다 공유 자리를 연장하고, 연장과 반납이 실패해도 스트림은 이어지고 닫힌다', async () => {
      const { calls, slotOwners, sseSlots, sync } = recordingStores();
      const failing: SseSlotStore = {
        ...sseSlots,
        renew: async (slot, max) => {
          await sseSlots.renew(slot, max);
          throw new Error('slots down');
        },
        release: async (slot) => {
          await sseSlots.release(slot);
          throw new Error('slots down');
        },
      };
      const { received, sseConnections, userId } = await openStream({ sseSlots: failing, sync });
      const pings = () => received.text.split('event: ping\n').length - 1;
      await advance(PING_INTERVAL_MS - 1);
      expect(pings()).toBe(0);
      await advance(1);
      expect(pings()).toBe(1);
      await advance(PING_INTERVAL_MS);
      expect(pings()).toBe(2);
      sseConnections.closeAllForUser(userId);
      await settle();
      expect(received.closed).toBe(true);
      expect(calls).toEqual(['acquire', 'subscribe', 'renew', 'renew', 'unsubscribe', 'release']);
      expect(slotOwners.size).toBe(1);
    });

    it('핑 차례에 세션을 확인하는 사이 끊기면, 이미 놓은 공유 자리를 연장하지 않는다', async () => {
      const { calls, ...stores } = recordingStores();
      const { reader } = await openStream(stores);
      jest.advanceTimersByTime(PING_INTERVAL_MS);
      await Promise.resolve();
      await reader.cancel();
      await settle();
      expect(calls).toEqual(['acquire', 'subscribe', 'unsubscribe', 'release']);
    });

    it('그 사용자의 변경 신호만 스트림으로 흘린다', async () => {
      const { sync } = recordingStores();
      const { received, reader, userId } = await openStream({ sync });
      const opened = received.text;
      sync.notify('someone-else');
      await settle();
      expect(received.text).toBe(opened);
      sync.notify(userId);
      await settle();
      expect(received.text).toBe(`${opened}event: change\ndata: \n\n`);
      await reader.cancel();
    });

    it('공유 자리를 확인하지 못하고 연 연결은 핑마다 다시 잡아 보고, 서버가 끊으면 바로 닫히며 자리를 놓는다', async () => {
      const { calls, ...stores } = recordingStores({ acquire: () => Promise.reject(new Error('slots down')) });
      const { received, sseConnections, userId } = await openStream(stores);
      await advance(PING_INTERVAL_MS);
      expect(received.text).toContain('event: ping');
      expect(sseConnections.closeAllForUser(userId)).toBe(1);
      await settle();
      expect(received.closed).toBe(true);
      await advance(PING_INTERVAL_MS);
      expect(calls).toEqual(['acquire', 'subscribe', 'acquire', 'unsubscribe', 'release']);
      expect(sseConnections.count(userId)).toBe(0);
    });

    it('공유 자리를 기다리는 사이 서버가 연결을 모두 끊으면, 스트림을 바로 닫고 두 자리를 놓는다', async () => {
      const asked = Promise.withResolvers<void>();
      const slot = Promise.withResolvers<boolean>();
      const { calls, ...stores } = recordingStores({
        acquire: () => {
          asked.resolve();
          return slot.promise;
        },
      });
      const { app, sseConnections } = setup({ ...stores, overrides: { sseMaxConnections: 1 } });
      const { accessToken, user } = await nativeSignup(app);
      const opening = sse(app, accessToken);
      await asked.promise;
      expect(sseConnections.closeAllForUser(user.id)).toBe(1);
      slot.resolve(true);
      expect(await (await opening).text()).toBe('');
      expect(calls).toEqual(['acquire', 'subscribe', 'unsubscribe', 'release']);
      expect(sseConnections.count(user.id)).toBe(0);
      expect(sseConnections.isFull).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('공유 자리를 기다리는 사이 같은 연결 id가 다시 붙으면, 앞의 스트림만 닫히고 뒤의 자리는 남는다 (T382)', async () => {
      const asked = Promise.withResolvers<void>();
      const slot = Promise.withResolvers<boolean>();
      const answers = [slot.promise];
      const { calls, ...stores } = recordingStores({
        acquire: () => {
          asked.resolve();
          return answers.shift() ?? Promise.resolve(true);
        },
      });
      const { app, sseConnections } = setup({ ...stores, overrides: { sseMaxConnections: 1 } });
      const { accessToken, user } = await nativeSignup(app);
      const tab = `?${SYNC_CONNECTION_PARAM}=${crypto.randomUUID()}`;
      const opening = sse(app, accessToken, tab);
      await asked.promise;
      const after = await sse(app, accessToken, tab);
      slot.resolve(true);
      expect(await (await opening).text()).toBe('');
      expect(calls).toEqual(['acquire', 'acquire', 'subscribe', 'subscribe', 'unsubscribe', 'release']);
      expect(sseConnections.count(user.id)).toBe(1);
      await after.body?.cancel();
      expect(sseConnections.count(user.id)).toBe(0);
      expect(sseConnections.isFull).toBe(false);
    });

    it('공유 자리의 답보다 빼앗겼다는 알림이 먼저 와도, 스트림을 바로 닫고 두 자리를 놓는다 (T382)', async () => {
      const asked = Promise.withResolvers<void>();
      const slot = Promise.withResolvers<boolean>();
      const { calls, slotOwners, ...stores } = recordingStores({
        acquire: () => {
          asked.resolve();
          return slot.promise;
        },
      });
      const takeovers = new InMemorySyncBroker({ logger: silentLogger });
      const { app, sseConnections } = setup({ ...stores, takeovers });
      const { accessToken, user } = await nativeSignup(app);
      const opening = sse(app, accessToken);
      await asked.promise;
      const [owner = ''] = slotOwners;
      const { leaseId }: SseSlot = JSON.parse(owner);
      takeovers.publishSeatTaken({ userId: user.id, leaseId });
      expect(sseConnections.count(user.id)).toBe(0);
      slot.resolve(true);
      expect(await (await opening).text()).toBe('');
      expect(calls).toEqual(['acquire', 'subscribe', 'unsubscribe', 'release']);
    });

    it('이 인스턴스의 상한에 걸리면 공유 자리를 묻지 않고, 어느 상한인지와 누구인지를 남긴다', async () => {
      const { calls, ...stores } = recordingStores();
      const { app, accessToken, userId, lines, reader } = await openStream({
        ...stores,
        overrides: { sseMaxConnectionsPerUser: 1 },
      });
      const over = await app.request(SYNC_EVENTS_PATH, {
        headers: { Authorization: `Bearer ${accessToken}`, 'X-Forwarded-For': '7.7.7.7', 'X-Request-Id': 'sse-over-limit-1' },
      });
      expect(signalledRetryMs(await over.text())).toBeWithin(30_000, 55_000);
      expect(calls).toEqual(['acquire', 'subscribe']);
      expect(lines.filter((line) => line.message === 'rate_limited')).toEqual([
        {
          level: 'warn',
          message: 'rate_limited',
          fields: {
            category: 'security',
            ip: '7.7.7.7',
            requestId: 'sse-over-limit-1',
            userId,
            rule: 'sseConnections',
            path: SYNC_EVENTS_PATH,
            scope: 'instance',
          },
        },
      ]);
      await reader.cancel();
    });
  });
});

describe('보안 이벤트 로그', () => {
  it('로그인 실패·성공·가입·리프레시 재사용·429를 남기고, 원문 이메일·비밀번호·토큰·갱신 키·가입 키는 남기지 않는다', async () => {
    const { app, lines } = setup({ rateLimits: { loginIp: { limit: 3, windowMs: 60_000 } } });
    const { refreshToken, accessToken } = await nativeSignup(app, { ip: '8.8.8.8' });
    await login(app, { ip: '8.8.8.8' }); // 실패
    const ok = await app.request(
      path('auth.login'),
      post({ email: EMAIL, password: PASSWORD }, { ip: '8.8.8.8', headers: NATIVE }),
    );
    const okBody = await data(ok);
    // 회전 후 옛 토큰 재사용 → 탐지
    const refreshKeys = ['a'.repeat(43), 'b'.repeat(43), 'malformed-refresh-key'];
    for (const refreshKey of refreshKeys) {
      await app.request(path('auth.refresh'), post({ refreshToken, refreshKey }, { ip: '8.8.8.8', headers: NATIVE }));
    }
    const signupKeys = [crypto.randomUUID(), 'malformed-signup-key'];
    const keyedEmail = 'keyed@tooday.app';
    const signupStatuses: number[] = [];
    for (const signupKey of [signupKeys[0], signupKeys[0], crypto.randomUUID(), signupKeys[1]]) {
      const input = { email: keyedEmail, password: PASSWORD, name: '테스터', signupKey };
      signupStatuses.push((await app.request(path('auth.signup'), post(input, { ip: '8.8.4.4' }))).status);
    }
    expect(signupStatuses).toEqual([200, 200, 409, 400]);
    // 429
    await login(app, { ip: '8.8.8.8' });
    await login(app, { ip: '8.8.8.8' });

    const securityLines = lines.filter((l) => l.fields?.category === 'security');
    const names = securityLines.map((l) => l.message);
    const events = securityLines.map((l) => ({ event: l.message, ...l.fields }));
    expect(names).toContain('auth_signup');
    expect(names).toContain('auth_login_failed');
    expect(names).toContain('auth_login_succeeded');
    expect(names).toContain('auth_refresh_reuse_detected');
    expect(names).toContain('rate_limited');

    const emailHash = createEmailHasher({ emailHashSecret: EMAIL_HASH_SECRET })(EMAIL);
    const failed = events.find((e) => e.event === 'auth_login_failed');
    expect(failed).toMatchObject({ ip: '8.8.8.8', emailHash });
    expect(events.find((e) => e.event === 'rate_limited')).toMatchObject({ rule: 'loginIp', path: 'auth.login', ip: '8.8.8.8' });

    const serialized = JSON.stringify(lines);
    const secrets = [
      EMAIL,
      PASSWORD,
      'wrong-password',
      ...refreshToken.split('.'),
      accessToken,
      String(okBody.accessToken),
      ...String(okBody.refreshToken).split('.'),
      ...refreshKeys,
      ...signupKeys,
      keyedEmail,
    ];
    for (const secret of secrets) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('SSE 상한 초과도 rate_limited로 남긴다', async () => {
    const { app, lines } = setup({ overrides: { sseMaxConnectionsPerUser: 1 } });
    const { accessToken } = await nativeSignup(app);
    const first = await app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${accessToken}` } });
    const over = await app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(signalledRetryMs(await over.text())).toBeWithin(30_000, 55_000);
    await first.body?.cancel();
    const event = lines.find((l) => l.message === 'rate_limited');
    expect(event?.fields).toMatchObject({ rule: 'sseConnections', path: SYNC_EVENTS_PATH, scope: 'instance' });
    expect(JSON.stringify(lines)).not.toContain(accessToken);
  });
});
