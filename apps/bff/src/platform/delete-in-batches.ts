export type DeletedCounts = Record<string, number>;

export interface BatchLimits {
  /** 한 배치(트랜잭션)에서 테이블별로 지우는 최대 행 수 — 잠금·WAL을 짧게 유지한다 */
  batchSize: number;
  /** 한 번의 정리에서 돌릴 최대 배치 수 — 나머지는 다음 주기로 넘긴다(한 번에 DB를 오래 붙잡지 않게) */
  maxBatches: number;
}

export interface BatchedDeletion {
  deleted: DeletedCounts;
  finished: boolean;
}

const DEFAULT_BATCH_LIMITS: BatchLimits = { batchSize: 5_000, maxBatches: 100 };

function addCounts(total: DeletedCounts, batch: DeletedCounts): DeletedCounts {
  return Object.fromEntries(Object.entries(batch).map(([kind, count]) => [kind, (total[kind] ?? 0) + count]));
}

export function hasDeleted(deleted: DeletedCounts): boolean {
  return Object.values(deleted).some((count) => count > 0);
}

export async function deleteInBatches(
  deleteBatch: (limit: number) => Promise<DeletedCounts>,
  { batchSize, maxBatches }: BatchLimits = DEFAULT_BATCH_LIMITS,
): Promise<BatchedDeletion> {
  let deleted: DeletedCounts = {};
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const deletedInBatch = await deleteBatch(batchSize);
    deleted = addCounts(deleted, deletedInBatch);
    if (Object.values(deletedInBatch).every((count) => count < batchSize)) return { deleted, finished: true };
  }
  return { deleted, finished: false };
}
