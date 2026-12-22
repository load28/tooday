import { describe, expect, it } from 'bun:test';
import { type Kysely, sql } from 'kysely';
import { startAuditRetention } from '#bff/platform/db/audit-retention';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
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

async function storeEvents(ages: string[]): Promise<void> {
  const db = await ownerDatabase();
  for (const age of ages) {
    await sql`
      insert into audit_events (id, event, user_id, occurred_at)
      values (gen_random_uuid(), ${age}, gen_random_uuid(), now() - ${age}::interval)
    `.execute(db);
  }
}

async function fullScansOf(db: Kysely<DatabaseSchema>): Promise<number> {
  const { rows } = await sql<{ scans: number }>`
    select seq_scan::int as scans from pg_stat_xact_user_tables where relid = 'audit_events'::regclass
  `.execute(db);
  return rows[0]?.scans ?? 0;
}

const storedAges = async () => (await storedAuditEvents()).map(({ event }) => String(event));

async function runOnce(options: { batchSize?: number; maxBatches?: number } = {}) {
  const { logger, lines } = recordingLogger();
  const job = startAuditRetention({ db: await testDatabaseWithoutTruncate(), logger, intervalMs: 60_000, ...options });
  await job.runNow();
  job.stop();
  return lines;
}

let app: Awaited<ReturnType<typeof testDatabase>>;
const testDatabaseWithoutTruncate = async () => app;

describe('감사 기록 보존', () => {
  it('1년이 지난 행만 지우고 지운 수를 남긴다', async () => {
    app = await testDatabase();
    await storeEvents(['3 years', '1 year 1 minute', '1 year -1 minute', '0']);
    expect(await runOnce()).toEqual([{ level: 'info', message: 'audit_events_pruned', fields: { deleted: 2 } }]);
    expect(await storedAges()).toEqual(['1 year -1 minute', '0']);
    expect(await runOnce()).toEqual([]);
  });

  it('배치가 차는 동안 오래된 것부터 지우고, 한 번에 정한 배치 수까지만 돈다', async () => {
    app = await testDatabase();
    await storeEvents(['2 years', '6 years', '4 years', '3 years', '5 years']);
    expect(await runOnce({ batchSize: 2, maxBatches: 2 })).toEqual([
      { level: 'info', message: 'audit_events_pruned', fields: { deleted: 4 } },
    ]);
    expect(await storedAges()).toEqual(['2 years']);
  });

  it('지울 행을 찾을 때 표 전체를 읽지 않는다', async () => {
    const db = await ownerDatabase();
    await testDatabase();
    await sql`
      insert into audit_events (id, event, user_id, occurred_at)
      select gen_random_uuid(), 'x', gen_random_uuid(), now() - n * interval '2 hours' from generate_series(1, 10000) n
    `.execute(db);
    await sql`analyze audit_events`.execute(db);
    const fullScans = await db.transaction().execute(async (tx) => {
      const before = await fullScansOf(tx);
      await sql`select prune_audit_events(10)`.execute(tx);
      return (await fullScansOf(tx)) - before;
    });
    expect(fullScans).toBe(0);
  });
});
