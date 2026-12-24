import { describe, expect, it } from 'bun:test';
import { currentUserResponseSchema } from '@tooday/shared';
import {
  NATIVE_CLIENT_HEADERS,
  nativeAuthResponseSchema,
  postJson,
  refreshCookieHeader,
  SIGNUP_BODY,
  setup,
  signup,
  trpcPath,
  unwrapTrpcData,
} from '#bff/app.fixture';
import { serializeAccessCookie, serializeAuthCookieRemovals, serializeRefreshCookie } from '#bff/modules/auth/cookies';
import type { BffConfig } from '#bff/platform/config';
import { PRIVATE_CACHE_CONTROL } from '#bff/trpc/cache';

function accessCookieHeader({ config, token }: { config: BffConfig; token: string }): string {
  return `${config.accessCookieName}=${token}`;
}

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
});
