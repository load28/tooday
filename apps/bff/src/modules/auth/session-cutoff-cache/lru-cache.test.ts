import { describe, expect, it } from 'bun:test';
import { LruSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/lru-cache';
import { at, cacheContract, TTL_MS } from '#bff/modules/auth/session-cutoff-cache/testing';

cacheContract('LruSessionCutoffCache', async () => {
  let now = 0;
  return {
    cache: new LruSessionCutoffCache({ ttlMs: TTL_MS, now: () => now }),
    pass: async (ms) => {
      now += ms;
    },
  };
});

describe('LruSessionCutoffCache (T052 C)', () => {
  it('최대 개수를 넘으면 가장 오래 안 쓴 항목부터 내보낸다', async () => {
    const cache = new LruSessionCutoffCache({ ttlMs: TTL_MS, maxEntries: 2 });
    await cache.set('a', at(1));
    await cache.set('b', at(2));
    await cache.get('a'); // a를 최근 사용으로
    await cache.set('c', at(3)); // b가 밀려난다
    expect(await cache.get('b')).toBeUndefined();
    expect(await cache.get('a')).toEqual(at(1));
    expect(await cache.get('c')).toEqual(at(3));
    expect(cache.size).toBe(2);
  });

  it('개수를 정하지 않으면 50,000개까지 둔다', async () => {
    const cache = new LruSessionCutoffCache({ ttlMs: TTL_MS });
    for (let index = 0; index <= 50_000; index += 1) await cache.fill(`u${index}`, at(1));
    expect(cache.size).toBe(50_000);
  });

  it('만료된 항목은 읽을 때 지운다', async () => {
    let now = 0;
    const cache = new LruSessionCutoffCache({ ttlMs: TTL_MS, now: () => now });
    await cache.set('u', at(1));
    now = TTL_MS;
    await cache.get('u');
    expect(cache.size).toBe(0);
  });
});
