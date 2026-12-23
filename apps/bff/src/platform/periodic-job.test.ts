import { describe, expect, it } from 'bun:test';
import type { Logger } from '#bff/platform/logging';
import { startPeriodicJob } from '#bff/platform/periodic-job';
import { runWithoutLock, silentLogger } from '#bff/platform/testing';

const INTERVAL = 60_000;

function recordingLogger() {
  const lines: Array<{ level: string; message: string; fields?: Record<string, unknown> }> = [];
  const logger: Logger = {
    info: (message, fields) => lines.push({ level: 'info', message, fields }),
    warn: (message, fields) => lines.push({ level: 'warn', message, fields }),
    error: (message, fields) => lines.push({ level: 'error', message, fields }),
  };
  return { logger, lines };
}

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

describe('startPeriodicJob', () => {
  it('첫 실행을 시작만 하고 끝나기를 기다리지 않는다', async () => {
    const { logger } = recordingLogger();
    const { opened, open } = gate();
    let runs = 0;
    const job = startPeriodicJob({
      name: 'job',
      intervalMs: INTERVAL,
      logger,
      failureEvent: 'job_failed',
      runJob: runWithoutLock(undefined),
      work: async () => {
        runs += 1;
        await opened;
      },
    });
    expect(job).not.toBeInstanceOf(Promise);
    expect(runs).toBe(1);
    open();
    await job.runNow();
    job.stop();
  });

  it('앞선 실행이 끝나기 전에는 새로 돌지 않고, 끝난 뒤에는 다시 돈다', async () => {
    const { logger } = recordingLogger();
    const { opened, open } = gate();
    let runs = 0;
    const job = startPeriodicJob({
      name: 'job',
      intervalMs: INTERVAL,
      logger,
      failureEvent: 'job_failed',
      runJob: runWithoutLock(undefined),
      work: async () => {
        runs += 1;
        await opened;
      },
    });
    const overlapping = job.runNow();
    expect(runs).toBe(1);
    open();
    await overlapping;
    expect(runs).toBe(1);
    await job.runNow();
    job.stop();
    expect(runs).toBe(2);
  });

  it('실패를 failureEvent로 남기고 다음 실행은 다시 돈다', async () => {
    const { logger, lines } = recordingLogger();
    const failures = [new Error('db down')];
    let runs = 0;
    const job = startPeriodicJob({
      name: 'job',
      intervalMs: INTERVAL,
      logger,
      failureEvent: 'job_failed',
      runJob: runWithoutLock(undefined),
      work: async () => {
        runs += 1;
        const failure = failures.shift();
        if (failure) throw failure;
      },
    });
    await job.runNow();
    await job.runNow();
    job.stop();
    expect(runs).toBe(2);
    expect(lines).toEqual([{ level: 'error', message: 'job_failed', fields: { message: 'db down' } }]);
  });

  it('문자열로 바꿀 수 없는 값으로 실패해도 failureEvent를 남기고 실행은 거절 없이 끝난다 (T193)', async () => {
    const { logger, lines } = recordingLogger();
    const job = startPeriodicJob({
      name: 'job',
      intervalMs: INTERVAL,
      logger,
      failureEvent: 'job_failed',
      runJob: runWithoutLock(undefined),
      work: () => Promise.reject(Object.create(null)),
    });
    await expect(job.runNow()).resolves.toBeUndefined();
    job.stop();
    expect(lines).toEqual([{ level: 'error', message: 'job_failed', fields: { message: '[unprintable object]' } }]);
  });

  it('멈추면 돌던 실행의 래퍼에도 까닭과 함께 알린다 (T288)', async () => {
    const { logger, lines } = recordingLogger();
    const { opened, open } = gate();
    const signals: AbortSignal[] = [];
    const job = startPeriodicJob<void>({
      name: 'job',
      intervalMs: INTERVAL,
      logger,
      failureEvent: 'job_failed',
      work: async () => {},
      runJob: async (_name, _work, stopping) => {
        signals.push(stopping);
        await opened;
        stopping.throwIfAborted();
      },
    });
    const running = job.runNow();
    expect(signals.map(({ aborted }) => aborted)).toEqual([false]);
    job.stop();
    open();
    await running;
    expect(lines).toEqual([{ level: 'error', message: 'job_failed', fields: { message: 'job stopped before it finished' } }]);
  });

  it('멈추면 주기가 와도 새로 돌지 않는다 (T288)', async () => {
    let runs = 0;
    const job = startPeriodicJob({
      name: 'job',
      intervalMs: 1,
      logger: silentLogger,
      failureEvent: 'job_failed',
      runJob: runWithoutLock(undefined),
      work: async () => {
        runs += 1;
      },
    });
    while (runs < 2) await Bun.sleep(1);
    job.stop();
    const runsWhenStopped = runs;
    await Bun.sleep(20);
    expect(runs).toBe(runsWhenStopped);
  });

  it('실행 래퍼에 작업 이름을 넘긴다', async () => {
    const { logger } = recordingLogger();
    const names: string[] = [];
    const job = startPeriodicJob({
      name: 'nightly',
      intervalMs: INTERVAL,
      logger,
      failureEvent: 'job_failed',
      work: async () => {},
      runJob: async (name, work) => {
        names.push(name);
        await work(undefined);
      },
    });
    await job.runNow();
    job.stop();
    expect(names).toEqual(['nightly']);
  });

  it('실행 래퍼를 빠뜨리면 컴파일에서 거부한다 (T282)', () => {
    const options = { name: 'job', intervalMs: INTERVAL, logger: silentLogger, failureEvent: 'job_failed', work: async () => {} };
    // @ts-expect-error
    const start = () => startPeriodicJob(options);
    expect(start).toBeFunction();
  });
});
