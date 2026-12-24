import { describe, expect, it, spyOn } from 'bun:test';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import type { SessionCutoff } from '#bff/modules/auth/ports';
import { renewSession } from '#bff/modules/auth/renew-session';
import { DOMAIN_ERROR_CODES } from '#bff/platform/errors';

const MINUTE_MS = 60_000;
const NO_CUTOFF: SessionCutoff = { exists: true, validAfterSeconds: null };
const KEY = 'k'.repeat(43);
const DB_DOWN = new Error('DB에 닿지 않는다');
const STORE_DOWN = new Error('토큰 저장소에 닿지 않는다');

async function setup({ reuseGraceMs = 0 } = {}) {
  const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: MINUTE_MS, absoluteTtlMs: 2 * MINUTE_MS, reuseGraceMs });
  const session = await refreshTokens.issue('user-1');
  const reused: Array<{ userId: string; sessionId: string }> = [];
  const renew = (
    presented: string,
    getSessionCutoff: (userId: string) => Promise<SessionCutoff>,
    refreshKey: string = crypto.randomUUID(),
  ) =>
    renewSession({
      users: { getSessionCutoff },
      refreshTokens,
      presented,
      refreshKey,
      onReuseDetected: (reusedSession) => reused.push(reusedSession),
    });
  return { refreshTokens, session, renew, reused };
}

describe('renewSession', () => {
  it('무효화 시각을 읽지 못하면 토큰을 바꾸지 않아, 같은 토큰으로 다시 갱신할 수 있다', async () => {
    const { session, renew, reused } = await setup();

    await expect(renew(session.token, () => Promise.reject(DB_DOWN))).rejects.toBe(DB_DOWN);
    expect(await renew(session.token, async () => NO_CUTOFF)).toMatchObject({ sessionId: session.sessionId });
    expect(reused).toEqual([]);
  });

  it('토큰을 바꾼 뒤에는 무효화 시각을 다시 읽지 않는다', async () => {
    const { session, renew } = await setup();
    let reads = 0;
    const failsOnSecondRead = async () => {
      reads += 1;
      if (reads > 1) throw DB_DOWN;
      return NO_CUTOFF;
    };
    expect(await renew(session.token, failsOnSecondRead)).toMatchObject({ sessionId: session.sessionId });
  });

  it('저장소에서 토큰을 찾다 실패하면 토큰을 바꾸지 않아, 같은 토큰으로 다시 갱신할 수 있다', async () => {
    const { refreshTokens, session, renew } = await setup();
    const find = spyOn(refreshTokens, 'findRenewableUserId').mockRejectedValueOnce(STORE_DOWN);
    try {
      await expect(renew(session.token, async () => NO_CUTOFF)).rejects.toBe(STORE_DOWN);
    } finally {
      find.mockRestore();
    }
    expect(await renew(session.token, async () => NO_CUTOFF)).toMatchObject({ sessionId: session.sessionId });
  });

  it('같은 갱신 키의 재시도도 무효화 시각을 읽고, 읽지 못하면 다시 시도할 수 있다', async () => {
    const { session, renew, reused } = await setup();
    const first = await renew(session.token, async () => NO_CUTOFF, KEY);

    await expect(renew(session.token, () => Promise.reject(DB_DOWN), KEY)).rejects.toBe(DB_DOWN);
    const again = await renew(session.token, async () => NO_CUTOFF, KEY);
    expect(again?.token).toBe(first?.token ?? '');
    expect(reused).toEqual([]);
  });

  it('답을 잃은 사이 무효화된 세션은 같은 갱신 키로 다시 와도 거절하고 폐기한다', async () => {
    const { refreshTokens, session, renew } = await setup();
    await renew(session.token, async () => NO_CUTOFF, KEY);
    const cutoff = { exists: true, validAfterSeconds: Math.floor(session.sessionCreatedAt / 1000) + 1 };

    expect(await renew(session.token, async () => cutoff, KEY)).toBeNull();
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
  });

  it('거절할 때는 세션 폐기가 끝난 뒤에 답하고, 폐기의 실패를 숨기지 않는다', async () => {
    const { refreshTokens, session, renew } = await setup();
    const revocation = Promise.withResolvers<void>();
    spyOn(refreshTokens, 'revoke').mockReturnValueOnce(revocation.promise);
    const answer = renew(session.token, async () => ({ exists: false, validAfterSeconds: null }));
    expect(await Promise.race([answer, Bun.sleep(20).then(() => 'waiting')])).toBe('waiting');
    revocation.reject(STORE_DOWN);
    await expect(answer).rejects.toBe(STORE_DOWN);
  });

  it('새 토큰이 쓰인 뒤에 같은 갱신 키로 온 옛 토큰은, 무효화 시각을 읽지 못해도 재사용으로 알리고 세션을 폐기한다', async () => {
    const { refreshTokens, session, renew, reused } = await setup();
    const next = await renew(session.token, async () => NO_CUTOFF, KEY);
    if (!next) throw new Error('갱신이 거절됐다');
    await renew(next.token, async () => NO_CUTOFF);

    expect(await renew(session.token, () => Promise.reject(DB_DOWN), KEY)).toBeNull();
    expect(reused).toEqual([{ userId: 'user-1', sessionId: session.sessionId }]);
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
  });

  it('유예 안에 이미 바뀐 토큰이 다시 오면 거절만 하고, 세션을 폐기하거나 재사용으로 알리지 않는다', async () => {
    const { refreshTokens, session, renew, reused } = await setup({ reuseGraceMs: MINUTE_MS });
    await refreshTokens.rotate(session.token);

    await expect(renew(session.token, async () => NO_CUTOFF)).rejects.toMatchObject({
      code: DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED,
    });
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(true);
    expect(reused).toEqual([]);
  });

  it('무효화 시각을 읽지 못해도, 이미 바뀐 토큰이 다시 오면 재사용으로 알리고 세션을 폐기한다', async () => {
    const { refreshTokens, session, renew, reused } = await setup();
    await refreshTokens.rotate(session.token);

    expect(await renew(session.token, () => Promise.reject(DB_DOWN))).toBeNull();
    expect(reused).toEqual([{ userId: 'user-1', sessionId: session.sessionId }]);
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
  });

  it('모르는 토큰은 무효화 시각을 읽지 않고 거절한다', async () => {
    const { renew, reused } = await setup();
    expect(await renew('unknown', () => Promise.reject(DB_DOWN))).toBeNull();
    expect(reused).toEqual([]);
  });

  it('무효화 시각을 읽지 않은 채 토큰이 바뀌면 거절하고 세션을 폐기한다', async () => {
    const { refreshTokens, session, renew } = await setup();
    refreshTokens.findRenewableUserId = async () => null;
    expect(await renew(session.token, async () => NO_CUTOFF)).toBeNull();
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
  });

  it('무효화 시각과 같은 초에 만든 세션은 갱신하고, 그보다 이른 초에 만든 세션은 거절하고 폐기한다', async () => {
    const { refreshTokens, session, renew } = await setup();
    const createdSeconds = Math.floor(session.sessionCreatedAt / 1000);

    const renewed = await renew(session.token, async () => ({ exists: true, validAfterSeconds: createdSeconds }));
    if (!renewed) throw new Error('갱신이 거절됐다');
    expect(await renew(renewed.token, async () => ({ exists: true, validAfterSeconds: createdSeconds + 1 }))).toBeNull();
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
  });

  it('사용자가 없으면 거절하고 세션을 폐기한다', async () => {
    const { refreshTokens, session, renew } = await setup();
    expect(await renew(session.token, async () => ({ exists: false, validAfterSeconds: null }))).toBeNull();
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
  });

  it('무효화 시각을 읽은 뒤 세션이 폐기되면 새 토큰을 주지 않는다', async () => {
    const { refreshTokens, session, renew, reused } = await setup();
    const readThenRevoked = async (userId: string) => {
      await refreshTokens.revokeAllForUser(userId);
      return NO_CUTOFF;
    };
    expect(await renew(session.token, readThenRevoked)).toBeNull();
    expect(await refreshTokens.isSessionLive(session.sessionId)).toBe(false);
    expect(reused).toEqual([]);
  });
});
