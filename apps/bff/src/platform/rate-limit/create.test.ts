import { describe, expect, it } from 'bun:test';
import { createRateLimiters } from '#bff/platform/rate-limit/create';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { RATE_LIMIT_KEY_PREFIX } from '#bff/platform/rate-limit/redis';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

const silent = { warn() {} };

describe('createRateLimiters (T179)', () => {
  it('Redis 연결이 없으면 두 모드 모두 같은 메모리 리미터다', () => {
    const { limiters, backend } = createRateLimiters({ redis: null, logger: silent });
    expect(backend).toBe('memory');
    expect(limiters.memory).toBeInstanceOf(MemoryRateLimiter);
    expect(limiters.open).toBe(limiters.memory);
  });

  it.skipIf(!redisTestUrl)('받은 Redis 연결로 센다 — 연결을 따로 열지 않는다', async () => {
    const redis = await testRedis();
    const { limiters, backend } = createRateLimiters({ redis, logger: silent });
    expect(backend).toBe('redis');
    await limiters.memory.hit('t179', 5, 60_000);
    await limiters.open.hit('t179', 5, 60_000);
    expect(await redis.send('GET', [`${RATE_LIMIT_KEY_PREFIX}t179`])).toBe('2');
  });
});
