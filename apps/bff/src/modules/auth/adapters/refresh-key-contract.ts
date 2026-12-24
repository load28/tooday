import { describe, expect, it, setSystemTime } from 'bun:test';
import type { RefreshToken, RefreshTokenStore } from '#bff/modules/auth/ports';
import { hashRefreshToken, sessionIdOfToken } from '#bff/modules/auth/refresh-token';
import { DOMAIN_ERROR_CODES } from '#bff/platform/errors';

const KEY = 'k'.repeat(43);
const OTHER_KEY = 'o'.repeat(43);
const SUPERSEDED = { code: DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED };
const TTL = { idleTtlMs: 60_000, absoluteTtlMs: 120_000 };

interface RefreshKeyContractOptions {
  makeStore(options: {
    idleTtlMs: number;
    absoluteTtlMs: number;
    reuseGraceMs: number;
  }): Promise<{ store: RefreshTokenStore; userId: string }>;
}

async function renewed(rotation: Promise<RefreshToken | null>): Promise<RefreshToken> {
  const token = await rotation;
  if (!token) throw new Error('갱신이 거절됐다');
  return token;
}

export function describeRefreshKeyContract({ makeStore }: RefreshKeyContractOptions): void {
  describe('갱신 키 (T267)', () => {
    async function setup({ reuseGraceMs = 0, idleTtlMs = TTL.idleTtlMs } = {}) {
      const { store, userId } = await makeStore({ ...TTL, idleTtlMs, reuseGraceMs });
      const old = await store.issue(userId);
      const reused: unknown[] = [];
      const rotate = (token: string, refreshKey?: string) =>
        store.rotate(token, { refreshKey, onReuseDetected: (session) => reused.push(session) });
      const expectReuse = () => expect(reused).toEqual([{ userId, sessionId: old.sessionId }]);
      return { store, userId, old, reused, rotate, expectReuse };
    }

    it('같은 갱신 키로 다시 보낸 옛 토큰에는 몇 번이든 같은 새 토큰을 준다', async () => {
      const { store, old, reused, rotate } = await setup();
      const first = await renewed(rotate(old.token, KEY));
      for (let retry = 0; retry < 3; retry += 1) {
        const again = await renewed(rotate(old.token, KEY));
        expect(again).toMatchObject({
          token: first.token,
          userId: first.userId,
          sessionId: first.sessionId,
          absoluteExpiresAt: first.absoluteExpiresAt,
          sessionCreatedAt: first.sessionCreatedAt,
        });
        expect(Math.abs(again.expiresAt - first.expiresAt)).toBeLessThan(1_000);
      }
      expect(reused).toEqual([]);
      expect(await store.isSessionLive(old.sessionId)).toBe(true);
      expect(await rotate(first.token, OTHER_KEY)).not.toBeNull();
    });

    it('같은 갱신 키로 동시에 보내면 모두 같은 새 토큰을 받는다', async () => {
      const { old, rotate } = await setup();
      const tokens = await Promise.all([1, 2, 3].map(() => renewed(rotate(old.token, KEY))));
      expect(new Set(tokens.map(({ token }) => token)).size).toBe(1);
    });

    it('새 토큰이 쓰인 뒤에는 같은 갱신 키여도 재사용으로 보고 세션을 폐기한다', async () => {
      const { store, old, rotate, expectReuse } = await setup();
      const next = await renewed(rotate(old.token, KEY));
      await renewed(rotate(next.token, OTHER_KEY));

      expect(await rotate(old.token, KEY)).toBeNull();
      expectReuse();
      expect(await store.isSessionLive(old.sessionId)).toBe(false);
    });

    it.each([
      ['다른 갱신 키', OTHER_KEY],
      ['갱신 키 없음', undefined],
    ])('훔친 쪽이 먼저 갱신하고 새 토큰을 쓰지 않아도, 주인이 옛 토큰을 내면 드러난다: %s', async (_name, ownerKey) => {
      const { store, old, rotate, expectReuse } = await setup();
      const stolen = await renewed(rotate(old.token, KEY));

      expect(await rotate(old.token, ownerKey)).toBeNull();
      expectReuse();
      expect(await store.isSessionLive(old.sessionId)).toBe(false);
      expect(await rotate(stolen.token, KEY)).toBeNull();
    });

    it('갱신 키 없이 바뀐 토큰은 뒤에 갱신 키를 실어도 재시도로 보지 않는다', async () => {
      const { old, rotate, expectReuse } = await setup();
      await renewed(rotate(old.token));
      expect(await rotate(old.token, KEY)).toBeNull();
      expectReuse();
    });

    it('유예 안에 다른 갱신 키로 오면 전처럼 거절만 하고 세션을 살려 둔다', async () => {
      const { store, old, reused, rotate } = await setup({ reuseGraceMs: 60_000 });
      const next = await renewed(rotate(old.token, KEY));
      await expect(rotate(old.token, OTHER_KEY)).rejects.toMatchObject(SUPERSEDED);
      expect(reused).toEqual([]);
      expect(await store.isSessionLive(old.sessionId)).toBe(true);
      expect((await renewed(rotate(old.token, KEY))).token).toBe(next.token);
    });

    it('유예 안이라도 새 토큰이 쓰인 뒤에 늦게 도착한 같은 갱신은 거절만 하고, 쓰이던 세션은 이어진다', async () => {
      const { old, reused, rotate } = await setup({ reuseGraceMs: 60_000 });
      const next = await renewed(rotate(old.token, KEY));
      const latest = await renewed(rotate(next.token, OTHER_KEY));

      await expect(rotate(old.token, KEY)).rejects.toMatchObject(SUPERSEDED);
      expect(reused).toEqual([]);
      expect(await rotate(latest.token, KEY)).not.toBeNull();
    });

    const REVOCATIONS = [
      ['로그아웃', (store: RefreshTokenStore, { token }: RefreshToken) => store.revoke(token)],
      ['그 사용자의 전체 폐기', (store: RefreshTokenStore, { userId }: RefreshToken) => store.revokeAllForUser(userId)],
      ['모든 사용자의 폐기', (store: RefreshTokenStore) => store.revokeAll()],
    ] as const;

    it.each(REVOCATIONS)('유예 안이라도 폐기된 세션의 옛 토큰에는 null로 답한다 (T327): %s', async (_name, revoke) => {
      const { store, old, reused, rotate } = await setup({ reuseGraceMs: 60_000 });
      await renewed(rotate(old.token, KEY));
      await revoke(store, old);
      expect(await rotate(old.token, OTHER_KEY)).toBeNull();
      expect(reused).toEqual([]);
    });

    it.each(REVOCATIONS)('답을 잃은 사이 세션이 폐기되면 같은 갱신 키여도 새 토큰을 주지 않는다: %s', async (_name, revoke) => {
      const { store, old, reused, rotate } = await setup();
      await renewed(rotate(old.token, KEY));
      await revoke(store, old);

      expect(await store.findRenewableUserId(old.token, KEY)).toBeNull();
      expect(await rotate(old.token, KEY)).toBeNull();
      expect(await store.isSessionLive(old.sessionId)).toBe(false);
      expect(reused).toEqual([]);
    });

    it('옛 토큰의 기록은 새 토큰만큼 남아, 옛 토큰의 idle 만료가 지나도 같은 갱신 키에 그때의 새 토큰을 다시 준다 (T329)', async () => {
      const { store, userId, old, reused, rotate } = await setup({ idleTtlMs: 1_000 });
      await Bun.sleep(500);
      const next = await renewed(rotate(old.token, KEY));
      await Bun.sleep(old.expiresAt - Date.now() + 50);
      await store.deleteExpired(10);

      expect(await store.findRenewableUserId(old.token, KEY)).toBe(userId);
      expect((await renewed(rotate(old.token, KEY))).token).toBe(next.token);
      expect(reused).toEqual([]);
      expect(await rotate(next.token, OTHER_KEY)).not.toBeNull();
    });

    it('옛 토큰의 idle 만료가 지나도 유예 안이면 거절만 하고, 먼저 갱신한 쪽은 이어진다 (T329)', async () => {
      const { store, old, reused, rotate } = await setup({ reuseGraceMs: 60_000, idleTtlMs: 1_000 });
      await Bun.sleep(500);
      const next = await renewed(rotate(old.token, KEY));
      await Bun.sleep(old.expiresAt - Date.now() + 50);
      await store.deleteExpired(10);

      await expect(rotate(old.token, OTHER_KEY)).rejects.toMatchObject(SUPERSEDED);
      expect(reused).toEqual([]);
      expect(await rotate(next.token, OTHER_KEY)).not.toBeNull();
    });

    it('findRenewableUserId는 이미 바뀐 토큰이면, 같은 갱신 키이고 새 토큰이 쓰이지 않았을 때만 사용자를 돌려준다', async () => {
      const { store, userId, old, rotate } = await setup();
      expect(await store.findRenewableUserId(old.token, KEY)).toBe(userId);
      const next = await renewed(rotate(old.token, KEY));
      expect(await store.findRenewableUserId(old.token, KEY)).toBe(userId);
      expect(await store.findRenewableUserId(old.token, OTHER_KEY)).toBeNull();
      expect(await store.findRenewableUserId(old.token)).toBeNull();
      await renewed(rotate(next.token, OTHER_KEY));
      expect(await store.findRenewableUserId(old.token, KEY)).toBeNull();
    });
  });

  describe('토큰은 자기 세션을 증명한다 (T329)', () => {
    async function setup({ idleTtlMs = TTL.idleTtlMs, reuseGraceMs = 0 } = {}) {
      const { store, userId } = await makeStore({ ...TTL, idleTtlMs, reuseGraceMs });
      const reused: unknown[] = [];
      const rotate = (token: string, refreshKey?: string) =>
        store.rotate(token, { refreshKey, onReuseDetected: (session) => reused.push(session) });
      return { store, userId, reused, rotate };
    }

    async function setupUnrecorded() {
      const context = await setup();
      const [current, other] = [await context.store.issue(context.userId), await context.store.issue(context.userId)];
      const [sessionSecret] = current.token.split('.');
      return { ...context, unrecorded: `${sessionSecret}.${'0'.repeat(64)}`, current, other };
    }

    it('갱신 키가 있든 없든 새 토큰은 옛 토큰과 같은 세션을 증명한다', async () => {
      const { store, userId, rotate } = await setup();
      const first = await store.issue(userId);
      const second = await renewed(rotate(first.token, KEY));
      const third = await renewed(rotate(second.token));
      expect([first, second, third].map(({ token }) => sessionIdOfToken(token))).toEqual(Array(3).fill(first.sessionId));
    });

    it('저장소에 기록이 없는 토큰도 살아 있는 세션의 것이면 재사용으로 보고, 그 세션만 폐기한다', async () => {
      const { store, userId, reused, rotate, unrecorded, current, other } = await setupUnrecorded();

      expect(await Promise.all([rotate(unrecorded, KEY), rotate(unrecorded, KEY)])).toEqual([null, null]);
      expect(reused).toEqual([{ userId, sessionId: current.sessionId }]);
      expect(await store.isSessionLive(current.sessionId)).toBe(false);
      expect(await rotate(current.token, KEY)).toBeNull();
      expect(await rotate(unrecorded, KEY)).toBeNull();
      expect(reused).toHaveLength(1);
      expect(await rotate(other.token, KEY)).not.toBeNull();
    });

    it('저장소에 기록이 없는 토큰으로 로그아웃해도 그 세션만 끝나고, 재사용으로 알리지 않는다', async () => {
      const { store, reused, rotate, unrecorded, current, other } = await setupUnrecorded();

      await store.revoke(unrecorded);
      expect(await store.isSessionLive(current.sessionId)).toBe(false);
      expect(await rotate(current.token, KEY)).toBeNull();
      expect(await rotate(other.token, KEY)).not.toBeNull();
      expect(reused).toEqual([]);
    });

    it('마지막 토큰까지 만료돼 끝난 세션의 토큰은 거절만 한다', async () => {
      const { store, userId, reused, rotate } = await setup({ idleTtlMs: 200 });
      const first = await store.issue(userId);
      const last = await renewed(rotate(first.token, KEY));
      await Bun.sleep(last.expiresAt - Date.now() + 20);
      expect(await rotate(first.token, OTHER_KEY)).toBeNull();
      await store.deleteExpired(10);
      expect(await rotate(first.token, OTHER_KEY)).toBeNull();
      expect(reused).toEqual([]);
    });

    it.each([0, TTL.absoluteTtlMs * 2])('절대 만료가 지난 세션의 토큰은 거절만 한다: 유예 %dms', async (reuseGraceMs) => {
      const { store, userId, reused, rotate } = await setup({ idleTtlMs: TTL.absoluteTtlMs, reuseGraceMs });
      const first = await store.issue(userId);
      await renewed(rotate(first.token, KEY));
      try {
        setSystemTime(new Date(first.absoluteExpiresAt));
        for (const refreshKey of [KEY, OTHER_KEY]) expect(await rotate(first.token, refreshKey)).toBeNull();
      } finally {
        setSystemTime();
      }
      expect(reused).toEqual([]);
    });

    it('지어낸 토큰은 살아 있는 세션의 id를 알아도 그 세션을 끝내지 못한다', async () => {
      const { store, userId, reused, rotate } = await setup();
      const { token, sessionId } = await store.issue(userId);
      const [sessionSecret = '', tokenSecret = ''] = token.split('.');
      const made = [
        `${sessionId}.${tokenSecret}`,
        `${tokenSecret}.${sessionSecret}`,
        sessionSecret,
        tokenSecret,
        `${sessionSecret}.`,
        `.${tokenSecret}`,
        '.',
        '',
      ];
      for (const madeToken of made) {
        expect(await rotate(madeToken, KEY)).toBeNull();
        await store.revoke(madeToken);
      }
      expect(reused).toEqual([]);
      expect(await store.isSessionLive(sessionId)).toBe(true);
      expect(await rotate(token, KEY)).not.toBeNull();
    });
  });
}

interface OldFormatContractOptions {
  makeStore(): Promise<{
    store: RefreshTokenStore;
    userId: string;
    replaceTokenHash(hashes: { from: string; to: string }): Promise<void>;
  }>;
}

export function describeOldFormatContract({ makeStore }: OldFormatContractOptions): void {
  describe('세션 비밀이 없는 옛 형식의 토큰도 이어 쓴다 (T329)', () => {
    async function setup() {
      const { store, userId, replaceTokenHash } = await makeStore();
      const { token, sessionId } = await store.issue(userId);
      const old = 'a'.repeat(64);
      await replaceTokenHash({ from: hashRefreshToken(token), to: hashRefreshToken(old) });
      const reused: unknown[] = [];
      const rotate = (presented: string, refreshKey?: string) =>
        store.rotate(presented, { refreshKey, onReuseDetected: (session) => reused.push(session) });
      return { store, userId, sessionId, old, reused, rotate };
    }

    it('회전하면 같은 세션의 옛 형식 토큰을 주고, 답을 잃은 재시도에는 그 토큰을 다시 준다', async () => {
      const { store, userId, sessionId, old, reused, rotate } = await setup();
      const next = await renewed(rotate(old, KEY));
      expect(next.token).toMatch(/^[0-9a-f]{64}$/);
      expect(next).toMatchObject({ userId, sessionId });
      expect((await renewed(rotate(old, KEY))).token).toBe(next.token);
      expect(await rotate(next.token, OTHER_KEY)).toMatchObject({ sessionId });
      expect(await store.isSessionLive(sessionId)).toBe(true);
      expect(reused).toEqual([]);
    });

    it('이미 바뀐 토큰이 다시 오면 재사용으로 보고 세션을 폐기한다', async () => {
      const { store, userId, sessionId, old, reused, rotate } = await setup();
      const next = await renewed(rotate(old, KEY));
      expect(await rotate(old, OTHER_KEY)).toBeNull();
      expect(reused).toEqual([{ userId, sessionId }]);
      expect(await store.isSessionLive(sessionId)).toBe(false);
      expect(await rotate(next.token, KEY)).toBeNull();
    });

    it.each([
      ['지금의 토큰', false],
      ['이미 바뀐 토큰', true],
    ])('로그아웃하면 세션이 끝난다: %s', async (_name, rotated) => {
      const { store, sessionId, old, reused, rotate } = await setup();
      if (rotated) await renewed(rotate(old, KEY));
      await store.revoke(old);
      expect(await store.isSessionLive(sessionId)).toBe(false);
      expect(await rotate(old, KEY)).toBeNull();
      expect(reused).toEqual([]);
    });
  });
}
