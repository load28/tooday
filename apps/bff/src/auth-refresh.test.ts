import { describe, expect, it, spyOn } from 'bun:test';
import { refreshResponseSchema } from '@tooday/shared';
import * as v from 'valibot';
import {
  NATIVE_CLIENT_HEADERS,
  postJson,
  refreshCookieHeader,
  SIGNUP_BODY,
  setup,
  signup,
  trpcPath,
  unwrapTrpcData,
} from '#bff/app.fixture';
import { serializeAuthCookieRemovals } from '#bff/modules/auth/cookies';
import { DOMAIN_ERROR_CODES } from '#bff/platform/errors';
import { recordingLogger } from '#bff/platform/testing';

const nativeRefreshResponseSchema = v.object({
  ...refreshResponseSchema.entries,
  accessToken: v.string(),
  refreshToken: v.string(),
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
