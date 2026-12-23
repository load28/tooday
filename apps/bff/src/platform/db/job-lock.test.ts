import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { type Kysely, sql } from 'kysely';
import { JOB_LOCK_NAMESPACE, lockedJobRunner, withJobLock } from '#bff/platform/db/job-lock';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgAppTestUrl, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import { rejectionOf, silentLogger } from '#bff/platform/testing';

const timeouts = {
  statementTimeoutMs: 10_000,
  idleInTransactionTimeoutMs: 10_000,
  connectTimeoutMs: 5_000,
  queryResponseTimeoutMs: 30_000,
};

const insertEvent = (db: Kysely<DatabaseSchema>, event: string) =>
  sql`insert into audit_events (id, event, user_id) values (gen_random_uuid(), ${event}, gen_random_uuid())`.execute(db);

async function cutHolderOnceAsleep(name: string): Promise<boolean> {
  const { rows } = await sql`
    select pg_terminate_backend(pid) from pg_locks
    where locktype = 'advisory' and granted and classid = ${JOB_LOCK_NAMESPACE} and objid = hashtext(${name})::oid
      and database = (select oid from pg_database where datname = current_database())
      and exists (select from pg_stat_activity where datname = current_database() and wait_event = 'PgSleep')
  `.execute(await ownerDatabase());
  return rows.length > 0;
}

// 두 Pod를 흉내 낸다 — 각자 풀을 가진 두 연결.
describe('withJobLock (T059, PostgreSQL)', () => {
  const podA = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 2, timeouts, logger: silentLogger });
  const podB = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 2, timeouts, logger: silentLogger });
  beforeAll(() => testDatabase().then(() => {}));
  afterAll(async () => {
    await podA.destroy();
    await podB.destroy();
  });

  it('동시에 시작하면 한 곳만 실행하고 다른 곳은 건너뛴다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let runs = 0;
    const first = withJobLock(podA, 'test-job', async () => {
      runs += 1;
      await gate;
      return 'a';
    });
    // A가 잠금을 잡을 시간을 준다
    await Bun.sleep(100);
    const second = await withJobLock(podB, 'test-job', async () => {
      runs += 1;
      return 'b';
    });
    release();
    expect(second).toEqual({ ran: false });
    expect(await first).toEqual({ ran: true, value: 'a' });
    expect(runs).toBe(1);
  });

  it('작업이 끝나거나 실패하면 잠금을 풀어 다음 실행이 가능하다', async () => {
    await expect(
      withJobLock(podA, 'test-job-2', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await withJobLock(podB, 'test-job-2', async () => 'ok')).toEqual({ ran: true, value: 'ok' });
    expect(await withJobLock(podA, 'test-job-2', async () => 'again')).toEqual({ ran: true, value: 'again' });
  });

  it('연결이 하나뿐인 풀에서도 작업을 끝낸다 (T288)', async () => {
    const single = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 1, timeouts, logger: silentLogger });
    const result = await withJobLock(single, 'single-connection', async (conn) => {
      const { rows } = await conn.transaction().execute((tx) => sql<{ answer: number }>`select 1 as answer`.execute(tx));
      return rows;
    }).finally(() => single.destroy());
    expect(result).toEqual({ ran: true, value: [{ answer: 1 }] });
  });

  it('작업의 트랜잭션이 실패해도 잠금을 풀고 연결을 되돌린다 (T288)', async () => {
    const single = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 1, timeouts, logger: silentLogger });
    const failed = await rejectionOf(
      withJobLock(single, 'failed-transaction', (conn) => conn.transaction().execute((tx) => sql`select 1 / 0`.execute(tx))),
    );
    const next = await withJobLock(podB, 'failed-transaction', async () => 'ok');
    const { rows } = await sql<{ answer: number }>`select 1 as answer`.execute(single).finally(() => single.destroy());
    expect(failed).toMatchObject({ message: 'division by zero' });
    expect(next).toEqual({ ran: true, value: 'ok' });
    expect(rows).toEqual([{ answer: 1 }]);
  });

  it('잠금을 쥔 연결이 끊기면 작업도 끊긴 까닭으로 멈춰, 다른 Pod와 겹치지 않는다 (T288)', async () => {
    const steps: string[] = [];
    const cut = rejectionOf(
      withJobLock(podA, 'cut-job', async (conn) => {
        for (const seconds of [2, 0]) {
          await conn.transaction().execute((tx) => sql`select pg_sleep(${seconds})`.execute(tx));
          steps.push('A');
        }
      }),
    );
    while (!(await cutHolderOnceAsleep('cut-job'))) await Bun.sleep(5);
    const takeOver = () => withJobLock(podB, 'cut-job', async () => steps.push('B'));
    while (!(await takeOver()).ran) await Bun.sleep(5);

    expect(await cut).toMatchObject({ code: '57P01', message: 'terminating connection due to administrator command' });
    expect(steps).toEqual(['B']);
  });

  it('멈추라고 하면 돌던 문장과 그 트랜잭션은 마치고 다음 문장부터 거절하며, 잠금을 푼다 (T288)', async () => {
    await testDatabase();
    const stopping = new AbortController();
    const reason = new Error('stopped');
    const running = lockedJobRunner(podA, (conn) => conn)(
      'stopped-job',
      async (conn) => {
        await conn.transaction().execute(async (tx) => {
          const inserting = insertEvent(tx, 'before stop');
          stopping.abort(reason);
          await inserting;
        });
        await conn.transaction().execute((tx) => insertEvent(tx, 'after stop'));
      },
      stopping.signal,
    );
    expect(await rejectionOf(running)).toBe(reason);
    expect((await storedAuditEvents()).map(({ event }): string => event)).toEqual(['before stop']);
    expect(await withJobLock(podB, 'stopped-job', async () => 'ok')).toEqual({ ran: true, value: 'ok' });
  });
});
