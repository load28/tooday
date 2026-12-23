import { type Kysely, sql } from 'kysely';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { type BatchLimits, deleteInBatches } from '#bff/platform/delete-in-batches';
import type { Logger } from '#bff/platform/logging';
import { type JobRunner, type PeriodicJob, startPeriodicJob } from '#bff/platform/periodic-job';

const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface StartAuditRetentionOptions {
  db: Kysely<DatabaseSchema>;
  logger: Logger;
  runJob: JobRunner;
  intervalMs?: number;
  limits?: BatchLimits;
}

function pruneBatch(db: Kysely<DatabaseSchema>, limit: number): Promise<{ deleted: number }> {
  return db.selectNoFrom(sql<number>`prune_audit_events(${limit})`.as('deleted')).executeTakeFirstOrThrow();
}

export function startAuditRetention({
  db,
  logger,
  runJob,
  intervalMs = PRUNE_INTERVAL_MS,
  limits,
}: StartAuditRetentionOptions): PeriodicJob {
  return startPeriodicJob({
    name: 'audit-retention',
    intervalMs,
    logger,
    failureEvent: 'audit_events_prune_failed',
    runJob,
    work: async () => {
      const { deleted, finished } = await deleteInBatches((limit) => pruneBatch(db, limit), limits);
      logger.info(finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', deleted);
    },
  });
}
