import { describe, expect, it } from 'bun:test';
import { sign } from 'hono/jwt';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { verifyLiveSession } from '#bff/modules/auth/session-liveness';

const SECRET = 'secret';
const INPUT = { email: 'one@tooday.app', password: 'password123', name: '하나' };

async function setup() {
  const users = new InMemoryUserStore();
  const user = await users.create(INPUT);
  const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
  const issued = await refreshTokens.issue(user.id);
  const accessTokens = createAccessTokenService({ secret: SECRET, ttlMs: 60_000 });
  const token = await accessTokens.sign({ userId: user.id, sessionId: issued.sessionId });
  return { users, user, refreshTokens, accessTokens, issued, token };
}

describe('verifyLiveSession + sessions_valid_after (T051 D v1.7)', () => {
  it('컷오프보다 이른 iat는 세션이 살아 있어도 거부, 같은 초·이후는 통과', async () => {
    const { users, user, refreshTokens, issued } = await setup();
    const accessTokens = createAccessTokenService({ secret: SECRET, ttlMs: 120_000 });
    const cutoff = Math.floor(Date.now() / 1000) - 10;
    await users.setSessionsValidAfter(user.id, cutoff);

    const mint = (iat: number) =>
      sign({ sub: user.id, sid: issued.sessionId, iat, exp: Math.floor(Date.now() / 1000) + 120 }, SECRET, 'HS256');

    const deps = { accessTokens, refreshTokens, users };
    expect(await verifyLiveSession({ token: await mint(cutoff - 1), ...deps })).toBeNull();
    expect(await verifyLiveSession({ token: await mint(cutoff), ...deps })).toBe(user.id);
    expect(await verifyLiveSession({ token: await mint(cutoff + 1), ...deps })).toBe(user.id);
  });

  it('iat가 없는 옛 토큰은 cutoff가 찍히면 거부(같은 초 엣지·배포 전 토큰)', async () => {
    const { users, user, refreshTokens, issued } = await setup();
    const accessTokens = createAccessTokenService({ secret: SECRET, ttlMs: 120_000 });
    const legacy = await sign({ sub: user.id, sid: issued.sessionId, exp: Math.floor(Date.now() / 1000) + 120 }, SECRET, 'HS256');
    const deps = { accessTokens, refreshTokens, users };
    expect(await verifyLiveSession({ token: legacy, ...deps })).toBe(user.id);
    await users.setSessionsValidAfter(user.id, Math.floor(Date.now() / 1000));
    expect(await verifyLiveSession({ token: legacy, ...deps })).toBeNull();
  });

  it('사용자가 없으면 세션이 살아 있어도 거부', async () => {
    const { users, user, refreshTokens, accessTokens, token } = await setup();
    await users.deleteById(user.id);
    expect(await verifyLiveSession({ token, accessTokens, refreshTokens, users })).toBeNull();
  });
});
