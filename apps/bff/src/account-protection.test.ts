import { beforeEach, describe, expect, it } from 'bun:test';
import { changePasswordResponseSchema, currentUserResponseSchema } from '@tooday/shared';
import type { RedisClient } from 'bun';
import {
  bearer,
  NATIVE_CLIENT_HEADERS,
  nativeAuthResponseSchema,
  postJson,
  refreshCookieHeader,
  SIGNUP_BODY,
  setup,
  setupSql,
  signup,
  type TestApp,
  trpcPath,
  unwrapTrpcData,
} from '#bff/app.fixture';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { serializeAuthCookieRemovals } from '#bff/modules/auth/cookies';
import type { BffConfig } from '#bff/platform/config';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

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
      app.request(trpcPath('auth.changePassword'), postJson({ input: { currentPassword, newPassword }, headers: bearer(token) }));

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
