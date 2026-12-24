import { describe, expect, it } from 'bun:test';
import { createRateLimiters } from '#bff/platform/rate-limit/create';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { RATE_LIMIT_KEY_PREFIX } from '#bff/platform/rate-limit/redis';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';

const silent = { warn() {} };

describe('createRateLimiters (T179)', () => {
  it('Redis 연결이 없으면 두 모드 모두 같은 메모리 리미터다', () => {
    const { limiters, backend } = createRateLimiters({ expectedReplicas: 1 }, { redis: null, logger: silent });
    expect(backend).toBe('memory');
    expect(limiters.memory).toBeInstanceOf(MemoryRateLimiter);
    expect(limiters.open).toBe(limiters.memory);
  });

  it.skipIf(!redisTestUrl)('받은 Redis 연결로 센다 — 연결을 따로 열지 않는다', async () => {
    const redis = await testRedis();
    const { limiters, backend } = createRateLimiters({ expectedReplicas: 1 }, { redis, logger: silent });
    expect(backend).toBe('redis');
    await limiters.memory.hit('t179', 5, 60_000);
    await limiters.open.hit('t179', 5, 60_000);
    expect(await redis.send('GET', [`${RATE_LIMIT_KEY_PREFIX}t179`])).toBe('2');
  });

  it('Redis가 멈추면 예상 Pod 수로 나눈 한도로 센다', async () => {
    const down = { send: () => Promise.reject(new Error('ECONNREFUSED')) };
    const { limiters } = createRateLimiters({ expectedReplicas: 3 }, { redis: down, logger: silent });
    for (let i = 0; i < 3; i += 1) expect((await limiters.memory.hit('loginIp:1.1.1.1', 10, 60_000)).allowed).toBe(true);
    expect((await limiters.memory.hit('loginIp:1.1.1.1', 10, 60_000)).allowed).toBe(false);
  });

  it('예상 Pod 수를 빠뜨리면 타입 오류다', () => {
    // @ts-expect-error
    expect(createRateLimiters({}, { redis: null, logger: silent })).toBeDefined();
  });
});
