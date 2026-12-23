import { describe, expect, it, spyOn } from 'bun:test';
import { startRefreshTokenSweep } from '#bff/modules/auth/refresh-token-sweeper';
import type { Logger } from '#bff/platform/logging';
import { runWithoutLock } from '#bff/platform/testing';

interface LogCall {
  level: 'info' | 'warn' | 'error';
  message: string;
  fields?: Record<string, unknown>;
}

function fakeLogger() {
  const calls: LogCall[] = [];
  const record = (level: LogCall['level']) => (message: string, fields?: Record<string, unknown>) => {
    calls.push({ level, message, fields });
  };
  const logger: Logger = { info: record('info'), warn: record('warn'), error: record('error') };
  return { logger, calls };
}

describe('startRefreshTokenSweep', () => {
  // intervalMs는 크게 둬 인터벌이 테스트 중 뜨지 않게 하고, 반환된 작업의 stop으로 타이머를 즉시 정리한다.
  const INTERVAL = 60_000;

  it('부팅을 막지 않고, 앞선 청소가 끝나기 전에는 겹쳐 돌지 않는다', async () => {
    const { logger } = fakeLogger();
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let count = 0;
    const job = startRefreshTokenSweep({
      logger,
      runJob: runWithoutLock({
        deleteExpired: async () => {
          count += 1;
          await released;
          return 0;
        },
      }),
      intervalMs: INTERVAL,
    });
    expect(job).not.toBeInstanceOf(Promise);
    const overlapping = job.runNow();
    expect(count).toBe(1);
    release();
    await overlapping;
    job.stop();
    expect(count).toBe(1);
  });

  it('부팅 시 즉시 1회 청소하고, 지운 게 있으면 로그를 남긴다', async () => {
    const { logger, calls } = fakeLogger();
    let count = 0;
    const job = startRefreshTokenSweep({
      logger,
      runJob: runWithoutLock({
        deleteExpired: async () => {
          count += 1;
          return 3;
        },
      }),
      intervalMs: INTERVAL,
    });
    await job.runNow();
    job.stop();
    expect(count).toBe(1);
    expect(calls).toContainEqual({ level: 'info', message: 'refresh_tokens_swept', fields: { deleted: 3 } });
  });

  it('주기를 주지 않으면 1시간마다 돈다', () => {
    const timer = spyOn(globalThis, 'setInterval');
    startRefreshTokenSweep({ logger: fakeLogger().logger, runJob: runWithoutLock({ deleteExpired: async () => 0 }) }).stop();
    expect(timer.mock.calls.map(([, ms]) => ms)).toEqual([60 * 60 * 1000]);
    timer.mockRestore();
  });

  it('지운 게 없으면 로그를 남기지 않는다', async () => {
    const { logger, calls } = fakeLogger();
    const job = startRefreshTokenSweep({
      logger,
      runJob: runWithoutLock({
        deleteExpired: async () => 0,
      }),
      intervalMs: INTERVAL,
    });
    await job.runNow();
    job.stop();
    expect(calls).toHaveLength(0);
  });

  it('batchSize개씩 지우다 덜 찬 배치에서 멈추고, 지운 합계를 로그로 남긴다', async () => {
    const { logger, calls } = fakeLogger();
    const batches = [2, 2, 1, 0];
    const limits: number[] = [];
    const job = startRefreshTokenSweep({
      logger,
      runJob: runWithoutLock({
        deleteExpired: async (limit) => {
          limits.push(limit);
          return batches.shift() ?? 0;
        },
      }),
      intervalMs: INTERVAL,
      limits: { batchSize: 2, maxBatches: 10 },
    });
    await job.runNow();
    job.stop();
    expect(limits).toEqual([2, 2, 2]);
    expect(calls).toEqual([{ level: 'info', message: 'refresh_tokens_swept', fields: { deleted: 5 } }]);
  });

  it('배치가 계속 꽉 차도 maxBatches에서 멈추고, 끝나지 않았다고 남긴다', async () => {
    const { logger, calls } = fakeLogger();
    let count = 0;
    const job = startRefreshTokenSweep({
      logger,
      runJob: runWithoutLock({
        deleteExpired: async (limit) => {
          count += 1;
          if (count > 10) throw new Error('maxBatches를 넘겼다');
          return limit;
        },
      }),
      intervalMs: INTERVAL,
      limits: { batchSize: 2, maxBatches: 3 },
    });
    await job.runNow();
    job.stop();
    expect(count).toBe(3);
    expect(calls).toEqual([{ level: 'info', message: 'refresh_token_sweep_unfinished', fields: { deleted: 6 } }]);
  });

  it('한도를 주지 않으면 5,000행씩 100번까지 지운다', async () => {
    const { logger, calls } = fakeLogger();
    const limits: number[] = [];
    const job = startRefreshTokenSweep({
      logger,
      runJob: runWithoutLock({
        deleteExpired: async (limit) => {
          limits.push(limit);
          return limit;
        },
      }),
      intervalMs: INTERVAL,
    });
    await job.runNow();
    job.stop();
    expect(limits).toEqual(Array(100).fill(5_000));
    expect(calls).toEqual([{ level: 'info', message: 'refresh_token_sweep_unfinished', fields: { deleted: 500_000 } }]);
  });

  it('deleteExpired가 던져도 삼키고 error 로그를 남긴다', async () => {
    const { logger, calls } = fakeLogger();
    const job = startRefreshTokenSweep({
      logger,
      runJob: runWithoutLock({
        deleteExpired: async () => {
          throw new Error('boom');
        },
      }),
      intervalMs: INTERVAL,
    });
    await job.runNow();
    job.stop();
    expect(calls).toContainEqual({ level: 'error', message: 'refresh_token_sweep_failed', fields: { message: 'boom' } });
  });

  it('실행 래퍼에 자기 작업 이름을 넘긴다 (T282)', () => {
    const names: string[] = [];
    const runJob = async (name: string) => {
      names.push(name);
    };
    startRefreshTokenSweep({ logger: fakeLogger().logger, runJob }).stop();
    expect(names).toEqual(['refresh-token-sweep']);
  });

  it('실행 래퍼를 빠뜨리면 컴파일에서 거부한다 (T282)', () => {
    const options = { logger: fakeLogger().logger };
    // @ts-expect-error
    const start = () => startRefreshTokenSweep(options);
    expect(start).toBeFunction();
  });
});
