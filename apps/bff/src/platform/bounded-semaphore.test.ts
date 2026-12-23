import { describe, expect, it, jest } from 'bun:test';
import { BoundedSemaphore, SemaphoreRejectedError } from '#bff/platform/bounded-semaphore';
import { rejectionOf } from '#bff/platform/testing';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('BoundedSemaphore (T052 C)', () => {
  it('동시 실행 수가 concurrency를 넘지 않고, 끝나는 대로 FIFO로 대기열이 빠진다', async () => {
    const semaphore = new BoundedSemaphore({ concurrency: 2, queueLimit: 10, maxWaitMs: 1_000 });
    const gates = Array.from({ length: 5 }, deferred);
    const started: number[] = [];
    let running = 0;
    let maxRunning = 0;
    const runs = gates.map((gate, index) =>
      semaphore.run(async () => {
        started.push(index);
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await gate.promise;
        running -= 1;
        return index;
      }),
    );
    await Bun.sleep(0);
    expect(semaphore.activeCount).toBe(2);
    expect(semaphore.queuedCount).toBe(3);
    expect(started).toEqual([0, 1]);

    gates[1]?.resolve();
    await Bun.sleep(0);
    expect(started).toEqual([0, 1, 2]);

    for (const gate of gates) gate.resolve();
    expect(await Promise.all(runs)).toEqual([0, 1, 2, 3, 4]);
    expect(maxRunning).toBe(2);
    expect(semaphore.activeCount).toBe(0);
    expect(semaphore.queuedCount).toBe(0);
  });

  it('대기열이 차면 즉시 queue_full로 거절한다', async () => {
    const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 1, maxWaitMs: 1_000 });
    const gate = deferred();
    const running = semaphore.run(() => gate.promise);
    const queued = semaphore.run(async () => 'queued');
    await expect(semaphore.run(async () => 'overflow')).rejects.toEqual(new SemaphoreRejectedError('queue_full'));
    gate.resolve();
    await running;
    expect(await queued).toBe('queued');
  });

  it('maxWaitMs를 넘긴 대기는 wait_timeout으로 빠지고 슬롯을 차지하지 않는다', async () => {
    const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 4, maxWaitMs: 20 });
    const gate = deferred();
    const running = semaphore.run(() => gate.promise);
    const timedOut = semaphore.run(async () => 'late');
    expect(await rejectionOf(timedOut)).toMatchObject({ reason: 'wait_timeout' });
    expect(semaphore.queuedCount).toBe(0);
    gate.resolve();
    await running;
    expect(semaphore.activeCount).toBe(0);
    expect(await semaphore.run(async () => 'next')).toBe('next');
  });

  it('작업이 실패해도 슬롯을 반환한다', async () => {
    const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 0, maxWaitMs: 1_000 });
    await expect(
      semaphore.run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(semaphore.activeCount).toBe(0);
    expect(await semaphore.run(async () => 'ok')).toBe('ok');
  });

  it('기다리다 취소된 작업은 바로 빠져 시작하지 않고, 앞뒤에 선 것은 그대로 차례를 받는다 (T302)', async () => {
    const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 4, maxWaitMs: 1_000 });
    const gate = deferred();
    const running = semaphore.run(() => gate.promise);
    const left = new AbortController();
    const started: string[] = [];
    const work = (name: string) => async () => {
      started.push(name);
    };
    const before = semaphore.run(work('before'), new AbortController().signal);
    const abandoned = rejectionOf(semaphore.run(work('abandoned'), left.signal));
    const after = semaphore.run(work('after'), new AbortController().signal);
    left.abort(new Error('떠남'));
    expect(await abandoned).toEqual(new Error('떠남'));
    expect([semaphore.activeCount, semaphore.queuedCount]).toEqual([1, 2]);
    gate.resolve();
    await Promise.all([running, before, after]);
    expect(started).toEqual(['before', 'after']);
    expect(semaphore.activeCount).toBe(0);
  });

  it('취소된 뒤에 온 작업은 자리가 비어 있어도 시작하지 않는다 (T302)', async () => {
    const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 0, maxWaitMs: 1_000 });
    let started = false;
    const work = async () => {
      started = true;
    };
    expect(await rejectionOf(semaphore.run(work, AbortSignal.abort(new Error('떠남'))))).toEqual(new Error('떠남'));
    expect([started, semaphore.activeCount]).toEqual([false, 0]);
  });

  it('차례를 받은 작업은 취소되고 대기 상한이 지나도 끝까지 돌고, 뒤에 선 것은 그대로 기다린다 (T302)', async () => {
    jest.useFakeTimers();
    try {
      const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 4, maxWaitMs: 100 });
      const [first, second] = [deferred(), deferred()];
      const left = new AbortController();
      const running = semaphore.run(() => first.promise);
      const granted = semaphore.run(() => second.promise.then(() => 'done'), left.signal);
      first.resolve();
      await running;
      jest.advanceTimersByTime(60);
      const waiting = semaphore.run(async () => 'next');
      left.abort();
      expect([semaphore.activeCount, semaphore.queuedCount]).toEqual([1, 1]);
      jest.advanceTimersByTime(60);
      expect([semaphore.activeCount, semaphore.queuedCount]).toEqual([1, 1]);
      second.resolve();
      expect(await Promise.all([granted, waiting])).toEqual(['done', 'next']);
      expect(semaphore.activeCount).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('자리를 넘겨받고 시작하기 전에 취소된 작업도 돌고, 자리를 돌려준다 (T302)', async () => {
    const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 4, maxWaitMs: 1_000 });
    const gate = deferred();
    const left = new AbortController();
    let started = false;
    const running = semaphore.run(() => gate.promise);
    const granted = semaphore.run(async () => {
      started = true;
    }, left.signal);
    gate.resolve();
    while (semaphore.queuedCount > 0) await Promise.resolve();
    expect(started).toBe(false);
    left.abort();
    await Promise.all([running, granted]);
    expect(started).toBe(true);
    expect(semaphore.activeCount).toBe(0);
  });

  it('취소로 빠진 작업의 대기 상한이 뒤늦게 와도 남은 대기는 그대로다 (T302)', async () => {
    jest.useFakeTimers();
    try {
      const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 4, maxWaitMs: 100 });
      const gate = deferred();
      const running = semaphore.run(() => gate.promise);
      const left = new AbortController();
      const abandoned = rejectionOf(semaphore.run(async () => {}, left.signal));
      left.abort(new Error('떠남'));
      expect(await abandoned).toEqual(new Error('떠남'));
      jest.advanceTimersByTime(60);
      const waiting = semaphore.run(async () => 'ran');
      jest.advanceTimersByTime(60);
      expect(semaphore.queuedCount).toBe(1);
      gate.resolve();
      await running;
      expect(await waiting).toBe('ran');
    } finally {
      jest.useRealTimers();
    }
  });

  it('대기 상한으로 빠진 작업은 그 뒤에 취소돼도 남은 대기를 건드리지 않는다 (T302)', async () => {
    jest.useFakeTimers();
    try {
      const semaphore = new BoundedSemaphore({ concurrency: 1, queueLimit: 4, maxWaitMs: 100 });
      const gate = deferred();
      const running = semaphore.run(() => gate.promise);
      const left = new AbortController();
      const timedOut = rejectionOf(semaphore.run(async () => {}, left.signal));
      jest.advanceTimersByTime(100);
      const waiting = semaphore.run(async () => 'ran');
      left.abort();
      expect(await timedOut).toMatchObject({ reason: 'wait_timeout' });
      expect(semaphore.queuedCount).toBe(1);
      gate.resolve();
      await running;
      expect(await waiting).toBe('ran');
    } finally {
      jest.useRealTimers();
    }
  });
});
