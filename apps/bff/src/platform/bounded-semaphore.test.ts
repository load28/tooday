import { describe, expect, it } from 'bun:test';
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
});
