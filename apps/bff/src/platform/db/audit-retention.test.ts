import { describe, expect, it } from 'bun:test';
import { type Kysely, type KyselyPlugin, sql } from 'kysely';
import { startAuditRetention } from '#bff/platform/db/audit-retention';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import type { Logger } from '#bff/platform/logging';
import type { JobRunner } from '#bff/platform/periodic-job';

function recordingLogger() {
  const lines: Array<{ level: string; message: string; fields?: Record<string, unknown> }> = [];
  const logger: Logger = {
    info: (message, fields) => lines.push({ level: 'info', message, fields }),
    warn: (message, fields) => lines.push({ level: 'warn', message, fields }),
    error: (message, fields) => lines.push({ level: 'error', message, fields }),
  };
  return { logger, lines };
}

function recordingResults() {
  const results: unknown[] = [];
  const plugin: KyselyPlugin = {
    transformQuery: ({ node }) => node,
    transformResult: async ({ result }) => {
      results.push(...result.rows);
      return result;
    },
  };
  return { plugin, results };
}

async function pruneOnce(
  db: Kysely<DatabaseSchema>,
  options: { runJob?: JobRunner; batchSize?: number; maxBatches?: number } = {},
) {
  const { logger, lines } = recordingLogger();
  const { plugin, results } = recordingResults();
  const job = startAuditRetention({
    db: db.withPlugin(plugin),
    logger,
    runJob: (_name, work) => work(),
    intervalMs: 60_000,
    ...options,
  });
  await job.runNow();
  job.stop();
  return { lines, batches: results };
}

async function storeEventsAged(ages: string[]): Promise<void> {
  const db = await ownerDatabase();
  for (const age of ages) {
    await sql`
      insert into audit_events (id, event, user_id, occurred_at)
      values (gen_random_uuid(), ${age}, gen_random_uuid(), now() - ${age}::interval)
    `.execute(db);
  }
}

const storedAges = async () => (await storedAuditEvents()).map(({ event }): string => event);

async function fullScans(db: Kysely<DatabaseSchema>): Promise<number> {
  const { rows } = await sql<{ seq_scan: string }>`
    select seq_scan from pg_stat_xact_user_tables where relid = 'audit_events'::regclass
  `.execute(db);
  return Number(rows[0]?.seq_scan);
}

describe('감사 기록 보존', () => {
  it('1년이 지난 행만 지우고, 지운 것이 없어도 끝났다고 남긴다', async () => {
    const db = await testDatabase();
    await storeEventsAged(['3 years', '1 year 1 minute', '1 year -1 minute', '0']);

    expect((await pruneOnce(db)).lines).toEqual([{ level: 'info', message: 'audit_events_pruned', fields: { deleted: 2 } }]);
    expect(await storedAges()).toEqual(['1 year -1 minute', '0']);
    expect((await pruneOnce(db)).lines).toEqual([{ level: 'info', message: 'audit_events_pruned', fields: { deleted: 0 } }]);
  });

  it('기본 배치는 5,000행이고, 꽉 차지 않으면 더 부르지 않는다', async () => {
    const db = await testDatabase();
    await sql`
      insert into audit_events (id, event, user_id, occurred_at)
      select gen_random_uuid(), 'x', gen_random_uuid(), now() - interval '2 years' from generate_series(1, 5001)
    `.execute(await ownerDatabase());

    const { lines, batches } = await pruneOnce(db);

    expect(batches).toEqual([{ deleted: 5_000 }, { deleted: 1 }]);
    expect(lines).toEqual([{ level: 'info', message: 'audit_events_pruned', fields: { deleted: 5_001 } }]);
  });

  it('오래된 것부터 지우고, 한 번에 정한 배치 수까지만 돈다', async () => {
    const db = await testDatabase();
    await storeEventsAged(['2 years', '6 years', '4 years', '3 years', '5 years']);

    const { batches, lines } = await pruneOnce(db, { batchSize: 2, maxBatches: 2 });

    expect(batches).toEqual([{ deleted: 2 }, { deleted: 2 }]);
    expect(lines).toEqual([{ level: 'info', message: 'audit_events_prune_unfinished', fields: { deleted: 4 } }]);
    expect(await storedAges()).toEqual(['2 years']);
  });

  it('지우지 못하면 오류를 남기고 행은 그대로다', async () => {
    const db = await testDatabase();
    await storeEventsAged(['2 years']);

    expect((await pruneOnce(db, { batchSize: -1 })).lines).toEqual([
      { level: 'error', message: 'audit_events_prune_failed', fields: { message: 'LIMIT must not be negative' } },
    ]);
    expect(await storedAges()).toEqual(['2 years']);
  });

  it('다른 Pod가 돌고 있어 건너뛰면 끝났다고 남기지 않는다', async () => {
    expect((await pruneOnce(await testDatabase(), { runJob: async () => {} })).lines).toEqual([]);
  });

  it('지울 행을 찾을 때 표 전체를 읽지 않는다', async () => {
    await testDatabase();
    const db = await ownerDatabase();
    await sql`
      insert into audit_events (id, event, user_id, occurred_at)
      select gen_random_uuid(), 'x', gen_random_uuid(), now() - n * interval '2 hours' from generate_series(1, 10000) n
    `.execute(db);
    await sql`analyze audit_events`.execute(db);

    const added = await db.transaction().execute(async (tx) => {
      const before = await fullScans(tx);
      await sql`select prune_audit_events(10)`.execute(tx);
      return (await fullScans(tx)) - before;
    });

    expect(added).toBe(0);
  });
});
