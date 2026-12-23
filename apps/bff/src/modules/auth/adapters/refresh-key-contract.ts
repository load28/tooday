import { describe, expect, it } from 'bun:test';
import type { RefreshToken, RefreshTokenStore } from '#bff/modules/auth/ports';

const KEY = 'k'.repeat(43);
const OTHER_KEY = 'o'.repeat(43);
const TTL = { idleTtlMs: 60_000, absoluteTtlMs: 120_000 };

interface RefreshKeyContractOptions {
  makeStore(options: typeof TTL & { reuseGraceMs: number }): Promise<{ store: RefreshTokenStore; userId: string }>;
}

async function renewed(rotation: Promise<RefreshToken | null>): Promise<RefreshToken> {
  const token = await rotation;
  if (!token) throw new Error('갱신이 거절됐다');
  return token;
}

export function describeRefreshKeyContract({ makeStore }: RefreshKeyContractOptions): void {
  describe('갱신 키 (T267)', () => {
    async function setup(reuseGraceMs = 0) {
      const { store, userId } = await makeStore({ ...TTL, reuseGraceMs });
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
      const { store, old, reused, rotate } = await setup(60_000);
      const next = await renewed(rotate(old.token, KEY));
      expect(await rotate(old.token, OTHER_KEY)).toBeNull();
      expect(reused).toEqual([]);
      expect(await store.isSessionLive(old.sessionId)).toBe(true);
      expect((await renewed(rotate(old.token, KEY))).token).toBe(next.token);
    });

    it('세션이 폐기되면 같은 갱신 키여도 되살아나지 않는다', async () => {
      const { store, old, reused, rotate } = await setup();
      await renewed(rotate(old.token, KEY));
      await store.revoke(old.token);
      expect(await rotate(old.token, KEY)).toBeNull();
      expect(await store.isSessionLive(old.sessionId)).toBe(false);
      expect(reused).toEqual([]);
    });

    it('findRenewableUserId는 이미 바뀐 토큰이면 같은 갱신 키일 때만 사용자를 돌려준다', async () => {
      const { store, userId, old, rotate } = await setup();
      expect(await store.findRenewableUserId(old.token, KEY)).toBe(userId);
      await renewed(rotate(old.token, KEY));
      expect(await store.findRenewableUserId(old.token, KEY)).toBe(userId);
      expect(await store.findRenewableUserId(old.token, OTHER_KEY)).toBeNull();
      expect(await store.findRenewableUserId(old.token)).toBeNull();
    });
  });
}
