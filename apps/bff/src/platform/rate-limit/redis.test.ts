import { describe, expect, it } from 'bun:test';
import { RATE_LIMIT_KEY_PREFIX, RedisRateLimiter } from '#bff/platform/rate-limit/redis';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { rejectionOf } from '#bff/platform/testing';

describe('RedisRateLimiter — 응답 해석 (Redis 없이)', () => {
  it('EVALSHA 하나로 키·윈도를 넘기고 count/pttl로 판정한다', async () => {
    const calls: Array<[string, string[]]> = [];
    let count = 0;
    const fake = {
      send: async (command: string, args: string[]) => {
        calls.push([command, args]);
        count += 1;
        return [count, 42_000];
      },
    };
    const limiter = new RedisRateLimiter(fake as never);
    expect(await limiter.hit('loginIp:1.2.3.4', 1, 60_000)).toEqual({ allowed: true, retryAfterMs: 0 });
    expect(await limiter.hit('loginIp:1.2.3.4', 1, 60_000)).toEqual({ allowed: false, retryAfterMs: 42_000 });
    const [command, args] = calls[0] ?? ['', []];
    expect(command).toBe('EVALSHA');
    expect(args.slice(1)).toEqual(['1', `${RATE_LIMIT_KEY_PREFIX}loginIp:1.2.3.4`, '60000']);
  });

  it('응답이 timeoutMs 안에 오지 않으면 던진다 (Redis 다운·재연결 중에 요청이 묶이지 않게)', async () => {
    const hanging = { send: () => new Promise(() => {}) };
    const limiter = new RedisRateLimiter(hanging as never, { timeoutMs: 20 });
    const startedAt = performance.now();
    expect(await rejectionOf(limiter.hit('k', 1, 1000))).toMatchObject({ message: 'rate limit redis timeout (20ms)' });
    expect(performance.now() - startedAt).toBeLessThan(500);
  });

  it('예상치 못한 응답이면 던진다 → FailoverRateLimiter가 장애 모드로 처리', async () => {
    const limiter = new RedisRateLimiter({ send: async () => 'OK' } as never);
    await expect(limiter.hit('k', 1, 1000)).rejects.toThrow();
  });
});

describe.skipIf(!redisTestUrl)('RedisRateLimiter (통합 — Redis 필요)', () => {
  it('limit까지 허용하고 넘으면 거부, 키에 윈도 TTL이 걸린다', async () => {
    const redis = await testRedis();
    const limiter = new RedisRateLimiter(redis);
    for (let i = 0; i < 3; i++) expect((await limiter.hit('t:k', 3, 60_000)).allowed).toBe(true);
    const denied = await limiter.hit('t:k', 3, 60_000);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    expect(denied.retryAfterMs).toBeLessThanOrEqual(60_000);
    const ttl = await redis.pttl(`${RATE_LIMIT_KEY_PREFIX}t:k`);
    expect(ttl).toBeGreaterThan(50_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it('윈도가 끝나면 다시 허용한다', async () => {
    const redis = await testRedis();
    const limiter = new RedisRateLimiter(redis);
    await limiter.hit('t:short', 1, 50);
    expect((await limiter.hit('t:short', 1, 50)).allowed).toBe(false);
    await Bun.sleep(80);
    expect((await limiter.hit('t:short', 1, 50)).allowed).toBe(true);
  });

  it('창을 줄이면 옛 창에서 막힌 키도 줄인 창 안에 풀린다 (T331)', async () => {
    const redis = await testRedis();
    const limiter = new RedisRateLimiter(redis);
    await limiter.hit('t:shrunk', 1, 60_000);
    expect(await limiter.hit('t:shrunk', 1, 30_000)).toEqual({ allowed: false, retryAfterMs: 30_000 });
    expect(await redis.pttl(`${RATE_LIMIT_KEY_PREFIX}t:shrunk`)).toBeLessThanOrEqual(30_000);
    const again = await limiter.hit('t:shrunk', 1, 30_000);
    expect(again.allowed).toBe(false);
    expect(again.retryAfterMs).toBeGreaterThan(20_000);
  });

  it('이미 시작한 창은 다시 오거나 창을 늘려도 제때 끝난다 (T331)', async () => {
    const redis = await testRedis();
    const limiter = new RedisRateLimiter(redis);
    await limiter.hit('t:started', 1, 60_000);
    await redis.pexpire(`${RATE_LIMIT_KEY_PREFIX}t:started`, 30_000);
    for (const windowMs of [60_000, 120_000]) {
      const denied = await limiter.hit('t:started', 1, windowMs);
      expect(denied.allowed).toBe(false);
      expect(denied.retryAfterMs).toBeLessThanOrEqual(30_000);
      expect(await redis.pttl(`${RATE_LIMIT_KEY_PREFIX}t:started`)).toBeLessThanOrEqual(30_000);
    }
  });

  it('만료가 없는 키를 만나면 지금의 창으로 만료를 건다 (T331)', async () => {
    const redis = await testRedis();
    const limiter = new RedisRateLimiter(redis);
    await redis.set(`${RATE_LIMIT_KEY_PREFIX}t:endless`, '5');
    expect(await limiter.hit('t:endless', 1, 60_000)).toEqual({ allowed: false, retryAfterMs: 60_000 });
    const ttl = await redis.pttl(`${RATE_LIMIT_KEY_PREFIX}t:endless`);
    expect(ttl).toBeGreaterThan(50_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it('동시 hit도 원자적으로 센다 (정확히 limit개만 허용)', async () => {
    const redis = await testRedis();
    const limiter = new RedisRateLimiter(redis);
    const results = await Promise.all(Array.from({ length: 50 }, () => limiter.hit('t:race', 20, 60_000)));
    expect(results.filter((r) => r.allowed)).toHaveLength(20);
  });
});
