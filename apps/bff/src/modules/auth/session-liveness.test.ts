import { describe, expect, it } from 'bun:test';
import { sign } from 'hono/jwt';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { checkSession } from '#bff/modules/auth/session-liveness';

const SECRET = 'secret';
const warnThrottled = () => {};
const retryWindow = { everyMs: 0, withinMs: 0 };
const INPUT = { email: 'one@tooday.app', password: 'password123', name: '하나', requestId: null };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function setup() {
  const users = new InMemoryUserStore();
  const user = await users.create(INPUT);
  const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
  const issued = await refreshTokens.issue(user.id);
  const accessTokens = createAccessTokenService({ jwtSecret: SECRET, jwtSecretPrevious: null, accessTtlMs: 60_000 });
  const token = await accessTokens.sign({ userId: user.id, sessionId: issued.sessionId });
  return { users, user, refreshTokens, accessTokens, issued, token };
}

describe('checkSession + sessions_valid_after (T051 D v1.7)', () => {
  it('컷오프보다 이른 iat는 세션이 살아 있어도 거부, 같은 초·이후는 통과', async () => {
    const { users, user, refreshTokens, issued } = await setup();
    const accessTokens = createAccessTokenService({ jwtSecret: SECRET, jwtSecretPrevious: null, accessTtlMs: 120_000 });
    const cutoff = Math.floor(Date.now() / 1000) - 10;
    await users.setSessionsValidAfter({ userId: user.id, validAfterSeconds: cutoff, event: 'auth_logout_all', requestId: null });

    const mint = (iat: number) =>
      sign({ sub: user.id, sid: issued.sessionId, iat, exp: Math.floor(Date.now() / 1000) + 120 }, SECRET, 'HS256');

    const deps = { accessTokens, refreshTokens, users, warnThrottled, retryWindow };
    expect(await checkSession({ token: await mint(cutoff - 1), ...deps })).toHaveProperty('status', 'rejected');
    expect(await checkSession({ token: await mint(cutoff), ...deps })).toHaveProperty('status', 'live');
    expect(await checkSession({ token: await mint(cutoff + 1), ...deps })).toHaveProperty('status', 'live');
  });

  it('iat가 없는 옛 토큰은 cutoff가 찍히면 거부(같은 초 엣지·배포 전 토큰)', async () => {
    const { users, user, refreshTokens, issued } = await setup();
    const accessTokens = createAccessTokenService({ jwtSecret: SECRET, jwtSecretPrevious: null, accessTtlMs: 120_000 });
    const legacy = await sign({ sub: user.id, sid: issued.sessionId, exp: Math.floor(Date.now() / 1000) + 120 }, SECRET, 'HS256');
    const deps = { accessTokens, refreshTokens, users, warnThrottled, retryWindow };
    expect(await checkSession({ token: legacy, ...deps })).toHaveProperty('status', 'live');
    await users.setSessionsValidAfter({
      userId: user.id,
      validAfterSeconds: Math.floor(Date.now() / 1000),
      event: 'auth_logout_all',
      requestId: null,
    });
    expect(await checkSession({ token: legacy, ...deps })).toHaveProperty('status', 'rejected');
  });

  it('사용자가 없으면 세션이 살아 있어도 거부', async () => {
    const { users, user, refreshTokens, accessTokens, token } = await setup();
    const verified = await users.verifyPasswordById({ userId: user.id, password: INPUT.password });
    if (!verified) throw new Error('비밀번호 확인이 실패했다');
    await users.deleteAccount({ verified, requestId: null });
    const deps = { token, accessTokens, refreshTokens, users, warnThrottled, retryWindow };
    expect(await checkSession(deps)).toHaveProperty('status', 'rejected');
  });

  it('세션 라이브니스와 cutoff 조회를 차례로 기다리지 않고 함께 시작한다', async () => {
    const { users, user, refreshTokens, accessTokens, token } = await setup();
    const asked: string[] = [];
    const firstLookup = deferred();
    const release = deferred();
    const isSessionLive = refreshTokens.isSessionLive.bind(refreshTokens);
    const getSessionCutoff = users.getSessionCutoff.bind(users);
    refreshTokens.isSessionLive = async (sessionId) => {
      asked.push('live');
      firstLookup.resolve();
      await release.promise;
      return isSessionLive(sessionId);
    };
    users.getSessionCutoff = async (userId) => {
      asked.push('cutoff');
      firstLookup.resolve();
      await release.promise;
      return getSessionCutoff(userId);
    };

    const verified = checkSession({ token, accessTokens, refreshTokens, users, warnThrottled, retryWindow });
    await firstLookup.promise;
    expect([...asked].sort()).toEqual(['cutoff', 'live']);
    release.resolve();
    expect(await verified).toHaveProperty('claims.userId', user.id);
  });

  it('라이브니스 조회가 실패하면 cutoff가 통과해도 들여보내지 않고, 폐기된 세션과 구분한다', async () => {
    const { users, refreshTokens, accessTokens, token } = await setup();
    refreshTokens.isSessionLive = () => Promise.reject(new Error('session store down'));
    const deps = { token, accessTokens, refreshTokens, users, warnThrottled, retryWindow };
    expect(await checkSession(deps)).toEqual({ status: 'unverifiable' });
  });

  it('cutoff 조회가 실패하면 세션이 살아 있어도 들여보내지 않고, 폐기된 세션과 구분한다', async () => {
    const { users, refreshTokens, accessTokens, token } = await setup();
    users.getSessionCutoff = () => Promise.reject(new Error('db down'));
    const deps = { token, accessTokens, refreshTokens, users, warnThrottled, retryWindow };
    expect(await checkSession(deps)).toEqual({ status: 'unverifiable' });
  });

  it('한쪽이 폐기됐다고 해도 다른 쪽을 읽지 못했으면 확인 못 함이다', async () => {
    const revoked = await setup();
    await revoked.refreshTokens.revoke(revoked.issued.token);
    revoked.users.getSessionCutoff = () => Promise.reject(new Error('db down'));
    expect(await checkSession({ ...revoked, warnThrottled, retryWindow })).toEqual({ status: 'unverifiable' });

    const unknownUser = await setup();
    unknownUser.users.getSessionCutoff = async () => ({ exists: false, validAfterSeconds: null });
    unknownUser.refreshTokens.isSessionLive = () => Promise.reject(new Error('session store down'));
    expect(await checkSession({ ...unknownUser, warnThrottled, retryWindow })).toEqual({ status: 'unverifiable' });
  });

  it('저장소가 답하지 못해도 없거나 틀린 토큰은 거절이다', async () => {
    const { users, refreshTokens, accessTokens, token } = await setup();
    refreshTokens.isSessionLive = () => Promise.reject(new Error('session store down'));
    for (const invalid of [null, `${token}x`]) {
      expect(await checkSession({ token: invalid, accessTokens, refreshTokens, users, warnThrottled, retryWindow })).toEqual({
        status: 'rejected',
      });
    }
  });

  it.each([
    { broken: 'live', asked: { live: 3, cutoff: 1 } },
    { broken: 'cutoff', asked: { live: 1, cutoff: 3 } },
  ] as const)('실패한 조회만 다시 묻고, 돌아온 저장소의 답을 따른다: $broken (T293)', async ({ broken, asked: expected }) => {
    const { users, user, refreshTokens, accessTokens, issued, token } = await setup();
    const asked = { live: 0, cutoff: 0 };
    const failTwice =
      <T>(name: keyof typeof asked, read: (id: string) => Promise<T>) =>
      async (id: string) => {
        asked[name] += 1;
        if (name === broken && asked[name] % 3 !== 0) throw new Error(`${name} down`);
        return read(id);
      };
    refreshTokens.isSessionLive = failTwice('live', refreshTokens.isSessionLive.bind(refreshTokens));
    users.getSessionCutoff = failTwice('cutoff', users.getSessionCutoff.bind(users));
    const deps = { token, accessTokens, refreshTokens, users, warnThrottled, retryWindow: { everyMs: 5, withinMs: 1_000 } };
    expect(await checkSession(deps)).toHaveProperty('claims.userId', user.id);
    expect(asked).toEqual(expected);
    await refreshTokens.revoke(issued.token);
    expect(await checkSession(deps)).toHaveProperty('status', 'rejected');
  });
});
