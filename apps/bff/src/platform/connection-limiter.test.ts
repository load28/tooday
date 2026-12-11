import { describe, expect, it } from 'bun:test';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';

describe('ConnectionLimiter', () => {
  it('키당 상한까지만 획득하고, 반환하면 다시 획득할 수 있다', () => {
    const limiter = new ConnectionLimiter(2);
    const a = limiter.tryAcquire('u1');
    const b = limiter.tryAcquire('u1');
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(limiter.tryAcquire('u1')).toBeNull();
    expect(limiter.tryAcquire('u2')).not.toBeNull(); // 다른 사용자는 별도
    a?.release();
    expect(limiter.count('u1')).toBe(1);
    expect(limiter.tryAcquire('u1')).not.toBeNull();
  });

  it('release를 여러 번 불러도 한 번만 반영된다 (abort + finally 중복 경로)', () => {
    const limiter = new ConnectionLimiter(5);
    const lease = limiter.tryAcquire('u1');
    limiter.tryAcquire('u1');
    lease?.release();
    lease?.release();
    lease?.release();
    expect(limiter.count('u1')).toBe(1);
  });

  it('closeAllForUser는 해당 사용자의 열린 연결만 abort하고 카운트를 정확히 한 번 되돌린다', () => {
    const limiter = new ConnectionLimiter(5);
    const aborted: string[] = [];
    const a1 = limiter.tryAcquire('u1');
    const a2 = limiter.tryAcquire('u1');
    const a3 = limiter.tryAcquire('u1');
    const b1 = limiter.tryAcquire('u2');
    a1?.onClose(() => aborted.push('a1'));
    a2?.onClose(() => aborted.push('a2'));
    a3?.onClose(() => aborted.push('a3'));
    b1?.onClose(() => aborted.push('b1'));

    expect(limiter.closeAllForUser('u1')).toBe(3);
    expect(aborted.sort()).toEqual(['a1', 'a2', 'a3']);
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.count('u2')).toBe(1);

    // abort 경로가 release를 다시 불러도 음수로 새지 않고, 다시 호출하면 0
    a1?.release();
    a2?.release();
    expect(limiter.closeAllForUser('u1')).toBe(0);
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.count('u2')).toBe(1);

    // 슬롯이 비었으므로 다시 획득할 수 있다
    expect(limiter.tryAcquire('u1')).not.toBeNull();
    b1?.release();
  });

  it('tryAcquire와 onClose 사이에 closeAllForUser가 해제하면, 늦게 온 onClose가 즉시 abort한다', () => {
    const limiter = new ConnectionLimiter(5);
    const lease = limiter.tryAcquire('u1');
    expect(lease).not.toBeNull();
    expect(limiter.closeAllForUser('u1')).toBe(1);
    expect(limiter.count('u1')).toBe(0);

    let aborted = false;
    lease?.onClose(() => {
      aborted = true;
    });
    expect(aborted).toBe(true);
    // 이미 해제된 lease의 abort가 카운트를 다시 건드리지 않는다
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.tryAcquire('u1')).not.toBeNull();
  });

  it('abort가 등록되지 않은 연결도 closeAllForUser가 카운트만은 되돌린다', () => {
    const limiter = new ConnectionLimiter(2);
    limiter.tryAcquire('u1');
    limiter.tryAcquire('u1');
    expect(limiter.closeAllForUser('u1')).toBe(2);
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.tryAcquire('u1')).not.toBeNull();
  });

  it('closeAll은 모든 사용자의 열린 연결을 닫고 카운트를 비운다 (T056)', () => {
    const limiter = new ConnectionLimiter(5);
    const aborted: string[] = [];
    limiter.tryAcquire('u1')?.onClose(() => aborted.push('a'));
    limiter.tryAcquire('u2')?.onClose(() => aborted.push('b'));
    expect(limiter.closeAll()).toBe(2);
    expect(aborted.sort()).toEqual(['a', 'b']);
    expect(limiter.count('u1')).toBe(0);
    expect(limiter.count('u2')).toBe(0);
    expect(limiter.closeAll()).toBe(0);
  });
});
