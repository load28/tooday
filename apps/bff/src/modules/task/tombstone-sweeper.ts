import type { PruneTombstonesResult, TombstonePruner } from '#bff/modules/task/ports';
import type { Logger } from '#bff/platform/logging';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 삭제 후 이 기간이 지난 tombstone을 지운다 — 이보다 오래 오프라인이던 기기는 스냅샷부터 다시 받는다 (T052 C) */
export const TOMBSTONE_RETENTION_MS = 30 * DAY_MS;
/** 정리 주기 — 부팅 1회 + 6시간마다 */
export const TOMBSTONE_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** 한 배치(트랜잭션)에서 테이블별로 지우는 최대 행 수 — 잠금·WAL을 짧게 유지한다 */
export const TOMBSTONE_PRUNE_BATCH_SIZE = 5_000;
/** 한 번의 정리에서 돌릴 최대 배치 수 — 나머지는 다음 주기로 넘긴다(한 번에 DB를 오래 붙잡지 않게) */
export const TOMBSTONE_MAX_BATCHES_PER_SWEEP = 100;

export interface PruneOnceOptions {
  pruner: TombstonePruner;
  now?: () => number;
  retentionMs?: number;
  batchSize?: number;
  maxBatches?: number;
}

/** 정리 1회 — 배치가 꽉 차는 동안 반복한다. 기준 시각은 시작 시점으로 고정한다. */
export async function pruneTombstonesOnce({
  pruner,
  now = Date.now,
  retentionMs = TOMBSTONE_RETENTION_MS,
  batchSize = TOMBSTONE_PRUNE_BATCH_SIZE,
  maxBatches = TOMBSTONE_MAX_BATCHES_PER_SWEEP,
}: PruneOnceOptions): Promise<PruneTombstonesResult> {
  const deletedBefore = new Date(now() - retentionMs);
  const total: PruneTombstonesResult = { tasks: 0, projects: 0 };
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const result = await pruner.pruneTombstones({ deletedBefore, limit: batchSize });
    total.tasks += result.tasks;
    total.projects += result.projects;
    if (result.tasks < batchSize && result.projects < batchSize) break;
  }
  return total;
}

export interface StartTombstoneSweepOptions extends PruneOnceOptions {
  logger: Logger;
  intervalMs?: number;
  /** T059: 실행 래퍼 — 배포 환경은 DB advisory lock으로 한 Pod에서만 돌린다. 기본은 그대로 실행. */
  runJob?: (name: string, work: () => Promise<void>) => Promise<void>;
}

/**
 * tombstone 정리를 주기적으로 돌린다(부팅 1회 + intervalMs). 부팅을 막지 않도록 첫 정리를 기다리지 않는다.
 * 이전 정리가 아직 돌고 있으면 이번 주기는 건너뛴다. 인터벌을 멈추는 함수를 반환한다.
 * 여러 인스턴스가 동시에 돌아도 SKIP LOCKED라 같은 행을 두 번 지우지 않는다. T059부터는 runJob(advisory lock)으로
 * 한 Pod에서만 돌아 같은 쿼리가 Pod 수만큼 겹치지 않는다.
 */
export function startTombstoneSweep({
  logger,
  intervalMs = TOMBSTONE_SWEEP_INTERVAL_MS,
  runJob = (_name, work) => work(),
  ...options
}: StartTombstoneSweepOptions): () => void {
  let running = false;
  const sweep = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await runJob('tombstone-sweep', async () => {
        const deleted = await pruneTombstonesOnce(options);
        if (deleted.tasks > 0 || deleted.projects > 0) logger.info('tombstones_pruned', { ...deleted });
      });
    } catch (error) {
      logger.error('tombstone_prune_failed', { message: error instanceof Error ? error.message : String(error) });
    } finally {
      running = false;
    }
  };
  void sweep();
  const timer = setInterval(() => void sweep(), intervalMs);
  return () => clearInterval(timer);
}
