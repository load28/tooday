import { expect, it, setSystemTime } from 'bun:test';
import { createSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache';
import { SESSION_CUTOFF_KEY_PREFIX } from '#bff/modules/auth/session-cutoff-cache/redis-cache';
import { NONE, TTL_MS } from '#bff/modules/auth/session-cutoff-cache/testing';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

it('Redis가 없으면 메모리에 두고, 받은 만료를 그대로 쓴다 (T348)', async () => {
  const cache = createSessionCutoffCache({ sessionCutoffCacheTtlMs: TTL_MS }, { redis: null });
  expect(cache.backend).toBe('memory');
  const start = Date.now();
  try {
    setSystemTime(new Date(start));
    await cache.fill('u1', NONE);
    setSystemTime(new Date(start + TTL_MS - 1));
    expect(await cache.get('u1')).toEqual(NONE);
    setSystemTime(new Date(start + TTL_MS));
    expect(await cache.get('u1')).toBeUndefined();
  } finally {
    setSystemTime();
  }
});

it.skipIf(!redisTestUrl)('Redis가 있으면 Redis에 두고, 받은 만료를 그대로 쓴다 (T348)', async () => {
  const redis = await testRedis();
  const cache = createSessionCutoffCache({ sessionCutoffCacheTtlMs: TTL_MS }, { redis });
  expect(cache.backend).toBe('redis');
  await cache.fill('u1', NONE);
  const left = Number(await redis.send('PTTL', [`${SESSION_CUTOFF_KEY_PREFIX}u1`]));
  expect(left).toBeGreaterThan(TTL_MS * 0.75);
  expect(left).toBeLessThanOrEqual(TTL_MS);
});
