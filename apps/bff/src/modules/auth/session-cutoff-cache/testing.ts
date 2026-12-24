import { describe, expect, it } from 'bun:test';
import type { SessionCutoff } from '#bff/modules/auth/ports';
import type { SessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/cache';
import { rejectionOf } from '#bff/platform/testing';

export const TTL_MS = 60 * 60_000;
export const NONE: SessionCutoff = { exists: true, validAfterSeconds: null };
export const DELETED: SessionCutoff = { exists: false, validAfterSeconds: null };
export const at = (validAfterSeconds: number): SessionCutoff => ({ exists: true, validAfterSeconds });

export interface CacheUnderTest {
  cache: SessionCutoffCache;
  pass(ms: number): Promise<void>;
}

const MOST_OF_TTL_MS = TTL_MS * 0.75;
const REST_OF_TTL_MS = TTL_MS - MOST_OF_TTL_MS;

/** LRU·Redis 공통 계약 — 늦은 fill이 새 값을 되돌리지 않고, set은 단조(이른 값·삭제 표시 유지)이며, 만료는 set만 다시 잡는다 */
export function cacheContract(name: string, make: () => Promise<CacheUnderTest>, { skip = false } = {}) {
  describe.skipIf(skip)(`${name} — 경합 보호 (T052 C)`, () => {
    it('늦은 fill은 덮어쓴 cutoff를 옛 값으로 되돌리지 않는다', async () => {
      const { cache } = await make();
      await cache.set('u1', at(200));
      await cache.fill('u1', at(100));
      await cache.fill('u1', NONE);
      expect(await cache.get('u1')).toEqual(at(200));
    });

    it('set은 더 이른 cutoff를 무시하고, 삭제 표시는 이후 쓰기로도 바뀌지 않는다', async () => {
      const { cache } = await make();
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

    it('저장할 수 없는 값(cutoff 없음)은 거절하고, 있던 값을 그대로 둔다', async () => {
      const { cache } = await make();
      await cache.set('u1', at(100));
      expect(await rejectionOf(cache.set('u1', NONE))).toMatchObject({
        message: 'session cutoff write requires a cutoff or a deletion',
      });
      expect(await cache.get('u1')).toEqual(at(100));
    });
  });

  describe.skipIf(skip)(`${name} — 만료 (T348)`, () => {
    it.each([
      { when: '처음 쓰면', before: undefined, write: at(100), kept: at(100) },
      { when: 'cutoff 없음을 덮으면', before: NONE, write: at(100), kept: at(100) },
      { when: '더 늦은 값으로 덮으면', before: at(100), write: at(200), kept: at(200) },
      { when: '같은 값을 다시 쓰면', before: at(100), write: at(100), kept: at(100) },
      { when: '더 이른 값이 와서 있던 값을 지켜도', before: at(200), write: at(100), kept: at(200) },
      { when: '삭제로 덮으면', before: at(100), write: DELETED, kept: DELETED },
      { when: '삭제 표시를 지켜도', before: DELETED, write: at(300), kept: DELETED },
    ])('set은 $when 만료를 처음부터 다시 잡는다', async ({ before, write, kept }) => {
      const { cache, pass } = await make();
      if (before) await cache.fill('u1', before);
      await pass(MOST_OF_TTL_MS);
      await cache.set('u1', write);
      await pass(MOST_OF_TTL_MS);
      expect(await cache.get('u1')).toEqual(kept);
      await pass(REST_OF_TTL_MS);
      expect(await cache.get('u1')).toBeUndefined();
    });

    it('읽거나 다시 채워도 만료가 늘지 않는다 — 다른 인스턴스가 못 받은 변경은 TTL까지만 늦는다', async () => {
      const { cache, pass } = await make();
      await cache.fill('u1', NONE);
      await pass(MOST_OF_TTL_MS);
      expect(await cache.get('u1')).toEqual(NONE);
      await cache.fill('u1', NONE);
      await pass(REST_OF_TTL_MS);
      expect(await cache.get('u1')).toBeUndefined();
    });

    it('만료된 뒤에는 다시 채울 수 있다', async () => {
      const { cache, pass } = await make();
      await cache.fill('u1', at(200));
      await pass(TTL_MS);
      await cache.fill('u1', at(100));
      expect(await cache.get('u1')).toEqual(at(100));
    });
  });
}
