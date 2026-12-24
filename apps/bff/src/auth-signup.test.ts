import { describe, expect, it, spyOn } from 'bun:test';
import { authResponseSchema, currentUserResponseSchema } from '@tooday/shared';
import {
  NATIVE_CLIENT_HEADERS,
  nativeAuthResponseSchema,
  postJson,
  SIGNUP_BODY,
  setup,
  setupSql,
  signup,
  trpcPath,
  unwrapTrpcData,
} from '#bff/app.fixture';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import { serializeAccessCookie, serializeRefreshCookie } from '#bff/modules/auth/cookies';
import { storedAuditEvents } from '#bff/platform/db/testing';
import type { Logger } from '#bff/platform/logging';
import { recordingLogger } from '#bff/platform/testing';
import { PRIVATE_CACHE_CONTROL } from '#bff/trpc/cache';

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
