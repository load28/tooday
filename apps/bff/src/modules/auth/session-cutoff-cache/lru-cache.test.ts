import { describe, expect, it } from 'bun:test';
import { LruSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/lru-cache';
import { at, cacheContract, NONE, TTL_MS } from '#bff/modules/auth/session-cutoff-cache/testing';

cacheContract('LruSessionCutoffCache', async () => new LruSessionCutoffCache({ ttlMs: TTL_MS }));

describe('LruSessionCutoffCache (T052 C)', () => {
  it('TTL이 지나면 미스, 최대 개수를 넘으면 가장 오래 안 쓴 항목부터 내보낸다', async () => {
    let now = 0;
    const cache = new LruSessionCutoffCache({ ttlMs: 100, maxEntries: 2, now: () => now });
    await cache.set('a', at(1));
    await cache.set('b', at(2));
    await cache.get('a'); // a를 최근 사용으로
    await cache.set('c', at(3)); // b가 밀려난다
    expect(await cache.get('b')).toBeUndefined();
    expect(await cache.get('a')).toEqual(at(1));
    expect(await cache.get('c')).toEqual(at(3));
    expect(cache.size).toBe(2);
    now = 100;
    expect(await cache.get('a')).toBeUndefined();
  });

  it('같은 cutoff로 다시 쓰면 TTL만 갱신하고, 저장할 수 없는 값(cutoff 없음)은 거절한다', async () => {
    let now = 0;
    const cache = new LruSessionCutoffCache({ ttlMs: 100, now: () => now });
    await cache.set('u', at(200));
    now = 90;
    await cache.set('u', at(200)); // 같은 값 — 허용, TTL 갱신
    now = 180;
    expect(await cache.get('u')).toEqual(at(200));
    now = 281;
    expect(await cache.get('u')).toBeUndefined();
    await expect(cache.set('u', NONE)).rejects.toThrow('cutoff or a deletion');
  });
});
