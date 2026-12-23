import { describe, expect, it, spyOn } from 'bun:test';
import { type Kysely, type KyselyPlugin, PostgresQueryCompiler, sql } from 'kysely';
import { startAuditRetention } from '#bff/platform/db/audit-retention';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import type { BatchLimits } from '#bff/platform/delete-in-batches';
import type { Logger } from '#bff/platform/logging';
import type { JobRunner } from '#bff/platform/periodic-job';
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

async function pruneOnce(db: Kysely<DatabaseSchema>, options: { runJob?: JobRunner; limits?: BatchLimits } = {}) {
  const { logger, lines } = recordingLogger();
  const { plugin, results } = recordingResults();
  const job = startAuditRetention({
    db: db.withPlugin(plugin),
    logger,
    runJob: runWithoutLock,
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

  it('한도를 주지 않으면 5,000행씩 100번까지 지운다', async () => {
    const limits: unknown[] = [];
    const everyBatchFull: KyselyPlugin = {
      transformQuery: ({ node, queryId }) => {
        limits.push(...new PostgresQueryCompiler().compileQuery(node, queryId).parameters);
        return node;
      },
      transformResult: async ({ result }) => ({ ...result, rows: [{ deleted: 5_000 }] }),
    };

    const { lines } = await pruneOnce((await testDatabase()).withPlugin(everyBatchFull));

    expect(limits).toEqual(Array(100).fill(5_000));
    expect(lines).toEqual([{ level: 'info', message: 'audit_events_prune_unfinished', fields: { deleted: 500_000 } }]);
  });

  it('오래된 것부터 지우고, 한 번에 정한 배치 수까지만 돈다', async () => {
    const db = await testDatabase();
    await storeEventsAged(['2 years', '6 years', '4 years', '3 years', '5 years']);

    const { batches, lines } = await pruneOnce(db, { limits: { batchSize: 2, maxBatches: 2 } });

    expect(batches).toEqual([{ deleted: 2 }, { deleted: 2 }]);
    expect(lines).toEqual([{ level: 'info', message: 'audit_events_prune_unfinished', fields: { deleted: 4 } }]);
    expect(await storedAges()).toEqual(['2 years']);
  });

  it('지우지 못하면 오류를 남기고 행은 그대로다', async () => {
    const db = await testDatabase();
    await storeEventsAged(['2 years']);

    expect((await pruneOnce(db, { limits: { batchSize: -1, maxBatches: 1 } })).lines).toEqual([
      { level: 'error', message: 'audit_events_prune_failed', fields: { message: 'LIMIT must not be negative' } },
    ]);
    expect(await storedAges()).toEqual(['2 years']);
  });

  it('주기를 주지 않으면 하루마다 돈다', async () => {
    const db = await testDatabase();
    const timer = spyOn(globalThis, 'setInterval');
    startAuditRetention({ db, logger: recordingLogger().logger, runJob: async () => {} }).stop();
    expect(timer.mock.calls.map(([, ms]) => ms)).toEqual([24 * 60 * 60 * 1000]);
    timer.mockRestore();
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

  it('실행 래퍼에 자기 작업 이름을 넘긴다 (T282)', async () => {
    const names: string[] = [];
    const runJob = async (name: string) => {
      names.push(name);
    };
    startAuditRetention({ db: await testDatabase(), logger: recordingLogger().logger, runJob }).stop();
    expect(names).toEqual(['audit-retention']);
  });

  it('실행 래퍼를 빠뜨리면 컴파일에서 거부한다 (T282)', () => {
    const start = (db: Kysely<DatabaseSchema>) =>
      // @ts-expect-error
      startAuditRetention({ db, logger: recordingLogger().logger });
    expect(start).toBeFunction();
  });
});
