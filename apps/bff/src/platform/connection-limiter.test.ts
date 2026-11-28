import { describe, expect, it } from 'bun:test';
import { ConnectionLimiter } from '@bff/platform/connection-limiter';

describe('ConnectionLimiter', () => {
  it('키당 상한까지만 획득하고, 반환하면 다시 획득할 수 있다', () => {
    const limiter = new ConnectionLimiter(2);
    const a = limiter.tryAcquire('u1');
    const b = limiter.tryAcquire('u1');
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(limiter.tryAcquire('u1')).toBeNull();
    expect(limiter.tryAcquire('u2')).not.toBeNull(); // 다른 사용자는 별도
    a?.();
    expect(limiter.count('u1')).toBe(1);
    expect(limiter.tryAcquire('u1')).not.toBeNull();
  });

  it('release를 여러 번 불러도 한 번만 반영된다 (abort + finally 중복 경로)', () => {
    const limiter = new ConnectionLimiter(5);
    const release = limiter.tryAcquire('u1');
    limiter.tryAcquire('u1');
    release?.();
    release?.();
    release?.();
    expect(limiter.count('u1')).toBe(1);
  });
});
