import { describe, expect, it, spyOn } from 'bun:test';
import type { PruneTombstonesInput, PruneTombstonesResult } from '#bff/modules/task/ports';
import { startTombstoneSweep, TOMBSTONE_RETENTION_MS } from '#bff/modules/task/tombstone-sweeper';
import type { Logger } from '#bff/platform/logging';
import { runWithoutLock } from '#bff/platform/testing';

function recordingLogger() {
  const lines: Array<{ level: string; message: string; fields?: Record<string, unknown> }> = [];
  const logger: Logger = {
    info: (message, fields) => lines.push({ level: 'info', message, fields }),
    warn: (message, fields) => lines.push({ level: 'warn', message, fields }),
    error: (message, fields) => lines.push({ level: 'error', message, fields }),
  };
  return { logger, lines };
}

const OUTCOMES: { name: string; result: PruneTombstonesResult; expected: ReturnType<typeof recordingLogger>['lines'] }[] = [
  { name: '지운 것이 없으면 남기지 않는다', result: { tasks: 0, projects: 0 }, expected: [] },
  {
    name: '프로젝트만 지워도 남긴다',
    result: { tasks: 0, projects: 1 },
    expected: [{ level: 'info', message: 'tombstones_pruned', fields: { tasks: 0, projects: 1 } }],
  },
  {
    name: '배치 수에 닿으면 끝나지 않았다고 남긴다',
    result: { tasks: 2, projects: 0 },
    expected: [{ level: 'info', message: 'tombstone_prune_unfinished', fields: { tasks: 6, projects: 0 } }],
  },
];

describe('startTombstoneSweep (T052 C)', () => {
  it('부팅 직후 1회 정리하고(30일 기준, 배치 5,000) 결과를 로그로 남긴다', async () => {
    const { logger, lines } = recordingLogger();
    const inputs: PruneTombstonesInput[] = [];
    const now = Date.parse('2026-11-29T00:00:00Z');
    const job = startTombstoneSweep({
      logger,
      runJob: runWithoutLock,
      now: () => now,
      intervalMs: 60_000,
      pruner: {
        pruneTombstones: async (input) => {
          inputs.push(input);
          return { tasks: 3, projects: 1 };
        },
      },
    });
    await job.runNow();
    job.stop();
    expect(inputs).toEqual([{ deletedBefore: new Date(now - TOMBSTONE_RETENTION_MS), limit: 5_000 }]);
    expect(lines).toEqual([{ level: 'info', message: 'tombstones_pruned', fields: { tasks: 3, projects: 1 } }]);
  });

  it('한도를 주지 않으면 5,000행씩 100번까지 지운다', async () => {
    const { logger, lines } = recordingLogger();
    const limits: number[] = [];
    const job = startTombstoneSweep({
      logger,
      runJob: runWithoutLock,
      intervalMs: 60_000,
      pruner: {
        pruneTombstones: async ({ limit }) => {
          limits.push(limit);
          return { tasks: limit, projects: 0 };
        },
      },
    });
    await job.runNow();
    job.stop();
    expect(limits).toEqual(Array(100).fill(5_000));
    expect(lines).toEqual([{ level: 'info', message: 'tombstone_prune_unfinished', fields: { tasks: 500_000, projects: 0 } }]);
  });

  it.each(OUTCOMES)('$name', async ({ result, expected }) => {
    const { logger, lines } = recordingLogger();
    const job = startTombstoneSweep({
      logger,
      runJob: runWithoutLock,
      intervalMs: 60_000,
      limits: { batchSize: 2, maxBatches: 3 },
      pruner: { pruneTombstones: async () => result },
    });
    await job.runNow();
    job.stop();
    expect(lines).toEqual(expected);
  });

  it('주기를 주지 않으면 6시간마다 돈다', () => {
    const timer = spyOn(globalThis, 'setInterval');
    startTombstoneSweep({
      logger: recordingLogger().logger,
      runJob: runWithoutLock,
      pruner: { pruneTombstones: async () => ({ tasks: 0, projects: 0 }) },
    }).stop();
    expect(timer.mock.calls.map(([, ms]) => ms)).toEqual([6 * 60 * 60 * 1000]);
    timer.mockRestore();
  });

  it('기준 시각은 시작할 때 하나로 고정한다', async () => {
    const { logger } = recordingLogger();
    let now = Date.parse('2026-11-29T00:00:00Z');
    const cutoffs: string[] = [];
    const job = startTombstoneSweep({
      logger,
      runJob: runWithoutLock,
      now: () => (now += 1_000),
      intervalMs: 60_000,
      limits: { batchSize: 2, maxBatches: 3 },
      pruner: {
        pruneTombstones: async ({ deletedBefore }) => {
          cutoffs.push(deletedBefore.toISOString());
          return { tasks: 2, projects: 0 };
        },
      },
    });
    await job.runNow();
    job.stop();
    expect(cutoffs).toEqual(Array(3).fill('2026-10-30T00:00:01.000Z'));
  });

  it('정리가 실패해도 프로세스를 죽이지 않고 에러 로그만 남긴다', async () => {
    const { logger, lines } = recordingLogger();
    const job = startTombstoneSweep({
      logger,
      runJob: runWithoutLock,
      intervalMs: 60_000,
      pruner: { pruneTombstones: () => Promise.reject(new Error('db down')) },
    });
    await job.runNow();
    job.stop();
    expect(lines).toEqual([{ level: 'error', message: 'tombstone_prune_failed', fields: { message: 'db down' } }]);
  });

  it('실행 래퍼에 자기 작업 이름을 넘긴다 (T282)', () => {
    const names: string[] = [];
    const runJob = async (name: string) => {
      names.push(name);
    };
    const pruner = { pruneTombstones: async () => ({ tasks: 0, projects: 0 }) };
    startTombstoneSweep({ pruner, logger: recordingLogger().logger, runJob }).stop();
    expect(names).toEqual(['tombstone-sweep']);
  });

  it('실행 래퍼를 빠뜨리면 컴파일에서 거부한다 (T282)', () => {
    const options = { logger: recordingLogger().logger, pruner: { pruneTombstones: async () => ({ tasks: 0, projects: 0 }) } };
    // @ts-expect-error
    const start = () => startTombstoneSweep(options);
    expect(start).toBeFunction();
  });
});
