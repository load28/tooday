import { type Kysely, sql } from 'kysely';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import type { Logger } from '#bff/platform/logging';
import { type JobRunner, type PeriodicJob, startPeriodicJob } from '#bff/platform/periodic-job';

const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 5_000;
const MAX_BATCHES_PER_RUN = 100;

export interface StartAuditRetentionOptions {
  db: Kysely<DatabaseSchema>;
  logger: Logger;
  runJob: JobRunner;
  intervalMs?: number;
  batchSize?: number;
  maxBatches?: number;
}

async function pruneBatch(db: Kysely<DatabaseSchema>, batchSize: number): Promise<number> {
  const { deleted } = await db
    .selectNoFrom(sql<number>`prune_audit_events(${batchSize})`.as('deleted'))
    .executeTakeFirstOrThrow();
  return deleted;
}

export function startAuditRetention({
  db,
  logger,
  runJob,
  intervalMs = PRUNE_INTERVAL_MS,
  batchSize = BATCH_SIZE,
  maxBatches = MAX_BATCHES_PER_RUN,
}: StartAuditRetentionOptions): PeriodicJob {
  const pruneInBatches = async (): Promise<{ deleted: number; finished: boolean }> => {
    let deleted = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const deletedInBatch = await pruneBatch(db, batchSize);
      deleted += deletedInBatch;
      if (deletedInBatch < batchSize) return { deleted, finished: true };
    }
    return { deleted, finished: false };
  };
  return startPeriodicJob({
    name: 'audit-retention',
    intervalMs,
    logger,
    failureEvent: 'audit_events_prune_failed',
    runJob,
    work: async () => {
      const { deleted, finished } = await pruneInBatches();
      logger.info(finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', { deleted });
    },
  });
}
