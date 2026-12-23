import { describe, expect, it } from 'bun:test';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import type { SessionCutoff } from '#bff/modules/auth/ports';
import { renewSession } from '#bff/modules/auth/renew-session';

const MINUTE_MS = 60_000;

async function setup(getSessionCutoff: () => Promise<SessionCutoff>) {
  const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: MINUTE_MS, absoluteTtlMs: 2 * MINUTE_MS });
  const session = await refreshTokens.issue('user-1');
  const reused: string[] = [];
  const renew = (presented: string) =>
    renewSession({
      users: { getSessionCutoff },
      refreshTokens,
      presented,
      onReuseDetected: ({ sessionId }) => reused.push(sessionId),
    });
  return { refreshTokens, session, renew, reused };
}

const valid: SessionCutoff = { exists: true, validAfterSeconds: null };
const afterEverySession: SessionCutoff = { exists: true, validAfterSeconds: Number.MAX_SAFE_INTEGER };

describe('renewSession', () => {
  it('무효화 시각을 읽지 못하면 토큰을 바꾸지 않아, 같은 토큰으로 다시 갱신할 수 있다', async () => {
    const failure = new Error('DB에 닿지 않는다');
    const answers = [() => Promise.reject(failure), () => Promise.resolve(valid)];
    const { session, renew, reused } = await setup(() => answers.shift()?.() ?? Promise.resolve(valid));

    await expect(renew(session.token)).rejects.toBe(failure);
    expect(await renew(session.token)).toMatchObject({ sessionId: session.sessionId });
    expect(reused).toEqual([]);
  });

  it.each([
    ['무효화 시각이 세션보다 늦다', afterEverySession],
    ['사용자가 없다', { exists: false, validAfterSeconds: null }],
  ])('%s: 거절하고 세션을 폐기한다', async (_label, cutoff) => {
    const { refreshTokens, session, renew } = await setup(async () => cutoff);
    expect(await renew(session.token)).toBeNull();
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
  });

  it('무효화된 세션이라도 이미 바뀐 토큰을 다시 내면 재사용으로 알린다', async () => {
    const { refreshTokens, session, renew, reused } = await setup(async () => afterEverySession);
    await refreshTokens.rotate(session.token);
    expect(await renew(session.token)).toBeNull();
    expect(reused).toEqual([session.sessionId]);
  });

  it('모르는 토큰은 무효화 시각을 읽지 않고 거절한다', async () => {
    const { renew } = await setup(() => Promise.reject(new Error('읽지 않아야 한다')));
    expect(await renew('unknown')).toBeNull();
  });
});
