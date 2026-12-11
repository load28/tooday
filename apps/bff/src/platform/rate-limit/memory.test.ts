import { describe, expect, it } from 'bun:test';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('MemoryRateLimiter — 고정 윈도', () => {
  it('limit번까지 허용하고 limit+1번째부터 거부한다 (경계)', async () => {
    const limiter = new MemoryRateLimiter({ now: clock().now });
    for (let i = 1; i <= 3; i++) {
      expect(await limiter.hit('k', 3, 60_000)).toEqual({ allowed: true, retryAfterMs: 0 });
    }
    const denied = await limiter.hit('k', 3, 60_000);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(60_000);
  });

  it('retryAfterMs는 윈도가 끝날 때까지 남은 시간이고, 윈도가 끝나면 다시 허용한다', async () => {
    const c = clock();
    const limiter = new MemoryRateLimiter({ now: c.now });
    await limiter.hit('k', 1, 10_000);
    c.advance(4_000);
    expect(await limiter.hit('k', 1, 10_000)).toEqual({ allowed: false, retryAfterMs: 6_000 });
    c.advance(5_999);
    expect((await limiter.hit('k', 1, 10_000)).allowed).toBe(false);
    c.advance(1);
    expect((await limiter.hit('k', 1, 10_000)).allowed).toBe(true);
  });

  it('키마다 따로 센다', async () => {
    const limiter = new MemoryRateLimiter({ now: clock().now });
    await limiter.hit('a', 1, 60_000);
    expect((await limiter.hit('a', 1, 60_000)).allowed).toBe(false);
    expect((await limiter.hit('b', 1, 60_000)).allowed).toBe(true);
  });

  it('만료된 윈도는 주기적으로 지워 키가 무한히 쌓이지 않는다', async () => {
    const c = clock();
    const limiter = new MemoryRateLimiter({ now: c.now });
    for (let i = 0; i < 100; i++) await limiter.hit(`ip-${i}`, 5, 1_000);
    expect(limiter.keys()).toHaveLength(100);
    c.advance(61_000);
    await limiter.hit('fresh', 5, 1_000);
    expect(limiter.keys()).toEqual(['fresh']);
  });
});
