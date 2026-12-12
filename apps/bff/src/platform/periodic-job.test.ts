import { describe, expect, it } from 'bun:test';
import type { Logger } from '#bff/platform/logging';
import { startPeriodicJob } from '#bff/platform/periodic-job';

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
        await work();
      },
    });
    await job.runNow();
    job.stop();
    expect(names).toEqual(['nightly']);
  });
});
