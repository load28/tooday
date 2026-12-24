import { describe, expect, it } from 'bun:test';
import type { SessionCutoff } from '#bff/modules/auth/ports';
import type { SessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/cache';

export const TTL_MS = 30_000;
export const NONE: SessionCutoff = { exists: true, validAfterSeconds: null };
export const DELETED: SessionCutoff = { exists: false, validAfterSeconds: null };
export const at = (validAfterSeconds: number): SessionCutoff => ({ exists: true, validAfterSeconds });

/** LRU·Redis 공통 계약 — 늦은 fill이 새 값을 되돌리지 않고, set은 단조(이른 값·삭제 표시 유지)다 */
export function cacheContract(name: string, make: () => Promise<SessionCutoffCache>, { skip = false } = {}) {
  describe.skipIf(skip)(`${name} — 경합 보호 (T052 C)`, () => {
    it('늦은 fill은 덮어쓴 cutoff를 옛 값으로 되돌리지 않는다', async () => {
      const cache = await make();
      await cache.set('u1', at(200));
      await cache.fill('u1', at(100));
      await cache.fill('u1', NONE);
      expect(await cache.get('u1')).toEqual(at(200));
    });

    it('set은 더 이른 cutoff를 무시하고, 삭제 표시는 이후 쓰기로도 바뀌지 않는다', async () => {
      const cache = await make();
      await cache.fill('u1', NONE);
      await cache.set('u1', at(100));
      expect(await cache.get('u1')).toEqual(at(100));
      await cache.set('u1', at(200));
      expect(await cache.get('u1')).toEqual(at(200));
      await cache.set('u1', at(150));
      expect(await cache.get('u1')).toEqual(at(200));
      await cache.set('u1', at(200));
      expect(await cache.get('u1')).toEqual(at(200));
      await cache.set('u1', DELETED);
      expect(await cache.get('u1')).toEqual(DELETED);
      await cache.set('u1', at(300));
      expect(await cache.get('u1')).toEqual(DELETED);
      await cache.fill('u1', at(400));
      expect(await cache.get('u1')).toEqual(DELETED);
    });
  });
}
