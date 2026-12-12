import { describe, expect, it } from 'bun:test';
import type { PruneTombstonesInput } from '#bff/modules/task/ports';
import { startTombstoneSweep, TOMBSTONE_PRUNE_BATCH_SIZE, TOMBSTONE_RETENTION_MS } from '#bff/modules/task/tombstone-sweeper';
import type { Logger } from '#bff/platform/logging';

function recordingLogger() {
  const lines: Array<{ level: string; message: string; fields?: Record<string, unknown> }> = [];
  const logger: Logger = {
    info: (message, fields) => lines.push({ level: 'info', message, fields }),
    warn: (message, fields) => lines.push({ level: 'warn', message, fields }),
    error: (message, fields) => lines.push({ level: 'error', message, fields }),
  };
  return { logger, lines };
}

describe('startTombstoneSweep (T052 C)', () => {
  it('부팅 직후 1회 정리하고(30일 기준, 배치 5,000) 결과를 로그로 남긴다', async () => {
    const { logger, lines } = recordingLogger();
    const inputs: PruneTombstonesInput[] = [];
    const now = Date.parse('2026-11-29T00:00:00Z');
    const job = startTombstoneSweep({
      logger,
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
    expect(inputs).toEqual([{ deletedBefore: new Date(now - TOMBSTONE_RETENTION_MS), limit: TOMBSTONE_PRUNE_BATCH_SIZE }]);
    expect(lines).toEqual([{ level: 'info', message: 'tombstones_pruned', fields: { tasks: 3, projects: 1 } }]);
  });

  it('정리가 실패해도 프로세스를 죽이지 않고 에러 로그만 남긴다', async () => {
    const { logger, lines } = recordingLogger();
    const job = startTombstoneSweep({
      logger,
      intervalMs: 60_000,
      pruner: { pruneTombstones: () => Promise.reject(new Error('db down')) },
    });
    await job.runNow();
    job.stop();
    expect(lines).toEqual([{ level: 'error', message: 'tombstone_prune_failed', fields: { message: 'db down' } }]);
  });
});
