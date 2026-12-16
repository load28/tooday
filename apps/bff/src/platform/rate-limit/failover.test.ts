import { describe, expect, it } from 'bun:test';
import { createRateLimiters, throttleBackendErrorLog } from '#bff/platform/rate-limit/create';
import { FailoverRateLimiter } from '#bff/platform/rate-limit/failover';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import type { RateLimiter } from '#bff/platform/rate-limit/ports';

const brokenRedis: RateLimiter = {
  hit: async () => {
    throw new Error('ECONNREFUSED');
  },
};

describe('FailoverRateLimiter — Redis 장애 처리', () => {
  it("'memory' 모드(login·signup·refresh)는 메모리 한도로 계속 막는다", async () => {
    const errors: string[] = [];
    const limiter = new FailoverRateLimiter({
      primary: brokenRedis,
      mode: 'memory',
      fallback: new MemoryRateLimiter(),
      onError: (_error, mode) => errors.push(mode),
    });
    expect((await limiter.hit('loginIp:1.1.1.1', 2, 60_000)).allowed).toBe(true);
    expect((await limiter.hit('loginIp:1.1.1.1', 2, 60_000)).allowed).toBe(true);
    const third = await limiter.hit('loginIp:1.1.1.1', 2, 60_000);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterMs).toBeGreaterThan(0);
    expect(errors).toEqual(['memory', 'memory', 'memory']);
  });

  it('메모리 대체 한도는 예상 Pod 수로 나눈다 (T065)', async () => {
    const limiter = new FailoverRateLimiter({
      primary: brokenRedis,
      mode: 'memory',
      fallback: new MemoryRateLimiter(),
      onError: () => {},
      fallbackLimitDivisor: 3,
    });
    // 한도 10 / Pod 3 → Pod마다 3
    for (let i = 0; i < 3; i += 1) expect((await limiter.hit('loginIp:2.2.2.2', 10, 60_000)).allowed).toBe(true);
    expect((await limiter.hit('loginIp:2.2.2.2', 10, 60_000)).allowed).toBe(false);
  });

  it("'open' 모드(그 외 tRPC)는 통과시키고 오류를 알린다", async () => {
    const errors: string[] = [];
    const limiter = new FailoverRateLimiter({ primary: brokenRedis, mode: 'open', onError: (_e, mode) => errors.push(mode) });
    for (let i = 0; i < 5; i++) {
      expect(await limiter.hit('trpcAnon:1.1.1.1', 1, 60_000)).toEqual({ allowed: true, retryAfterMs: 0 });
    }
    expect(errors).toHaveLength(5);
  });

  it('1차 리미터가 정상이면 그 결과를 그대로 쓴다', async () => {
    const fallback = new MemoryRateLimiter();
    const primary: RateLimiter = { hit: async () => ({ allowed: false, retryAfterMs: 1234 }) };
    const limiter = new FailoverRateLimiter({ primary, mode: 'memory', fallback, onError: () => {} });
    expect(await limiter.hit('k', 10, 1000)).toEqual({ allowed: false, retryAfterMs: 1234 });
    expect(fallback.keys()).toEqual([]);
  });

  it("'memory' 모드에 fallback이 없으면 생성 시점에 던진다", () => {
    expect(() => new FailoverRateLimiter({ primary: brokenRedis, mode: 'memory', onError: () => {} })).toThrow();
  });
});

describe('throttleBackendErrorLog — 경고 로그 1분 1회', () => {
  it('1분 안의 반복 오류는 한 번만 남기고, 건너뛴 횟수를 다음 로그에 싣는다', () => {
    let now = 0;
    const logs: Array<{ event: string; fields: Record<string, unknown> | undefined }> = [];
    const onError = throttleBackendErrorLog({
      logger: { warn: (event, fields) => logs.push({ event, fields }) },
      now: () => now,
    });
    onError(new Error('down'), 'open');
    for (let i = 0; i < 10; i++) {
      now += 5_000;
      onError(new Error('down'), 'open');
    }
    expect(logs).toEqual([{ event: 'rate_limit_backend_error', fields: { fallback: 'open', message: 'down', suppressed: 0 } }]);
    now = 60_000;
    onError(new Error('down'), 'memory');
    expect(logs).toHaveLength(2);
    expect(logs[1]).toEqual({
      event: 'rate_limit_backend_error',
      fields: { fallback: 'memory', message: 'down', suppressed: 10 },
    });
  });

  it('memory·open 두 리미터는 경고 창 하나를 같이 쓴다 — 원인이 같은 Redis라 1분에 한 줄', async () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> | undefined }> = [];
    const down = { send: () => Promise.reject(new Error('ECONNREFUSED')) };
    const { limiters } = createRateLimiters({ redis: down, logger: { warn: (event, fields) => logs.push({ event, fields }) } });
    expect((await limiters.memory.hit('loginIp:3.3.3.3', 5, 60_000)).allowed).toBe(true);
    expect((await limiters.open.hit('trpcAnon:3.3.3.3', 5, 60_000)).allowed).toBe(true);
    expect(logs).toEqual([
      { event: 'rate_limit_backend_error', fields: { fallback: 'memory', message: 'ECONNREFUSED', suppressed: 0 } },
    ]);
  });
});
