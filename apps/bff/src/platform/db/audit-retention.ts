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
  intervalMs?: number;
  batchSize?: number;
  maxBatches?: number;
  runJob?: JobRunner;
}

async function pruneBatch(db: Kysely<DatabaseSchema>, batchSize: number): Promise<number> {
  const { rows } = await sql<{ deleted: number }>`select prune_audit_events(${batchSize}) as deleted`.execute(db);
  return rows.reduce((sum, { deleted }) => sum + deleted, 0);
}

export function startAuditRetention({
  db,
  logger,
  intervalMs = PRUNE_INTERVAL_MS,
  batchSize = BATCH_SIZE,
  maxBatches = MAX_BATCHES_PER_RUN,
  runJob,
}: StartAuditRetentionOptions): PeriodicJob {
  const pruneInBatches = async (): Promise<number> => {
    let deleted = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const removed = await pruneBatch(db, batchSize);
      deleted += removed;
      if (removed < batchSize) break;
    }
    return deleted;
  };
  return startPeriodicJob({
    name: 'audit-retention',
    intervalMs,
    logger,
    failureEvent: 'audit_events_prune_failed',
    runJob,
    work: async () => {
      const deleted = await pruneInBatches();
      if (deleted > 0) logger.info('audit_events_pruned', { deleted });
    },
  });
}
