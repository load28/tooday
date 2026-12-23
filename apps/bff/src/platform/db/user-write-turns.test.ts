import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { type Kysely, sql } from 'kysely';
import { SqlProjectStore, SqlTaskStore } from '#bff/modules/task/adapters/sql';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgAppTestUrl, testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { rejectionOf, silentLogger } from '#bff/platform/testing';

const serverBusy = new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);

const BUSY = crypto.randomUUID();
const OTHER = crypto.randomUUID();
const TASK = { title: '몰린 쓰기', projectId: null, date: '2026-07-04', startAt: '09:00', durationMin: 30 };
const TIMEOUTS = {
  statementTimeoutMs: 10_000,
  idleInTransactionTimeoutMs: 10_000,
  connectTimeoutMs: 1_000,
  queryResponseTimeoutMs: 30_000,
};

describe('createPostgresDatabase가 여는 줄', () => {
  it('차례를 기다리는 상한은 문장 상한(statementTimeoutMs)이다', async () => {
    const open = (statementTimeoutMs: number) =>
      createPostgresDatabase({
        url: pgAppTestUrl,
        poolSize: 1,
        timeouts: { ...TIMEOUTS, statementTimeoutMs },
        logger: silentLogger,
      });
    const [short, long] = [open(20), open(10_000)];
    const { promise: opened, resolve: release } = Promise.withResolvers<void>();
    const running = [short, long].map(({ userWriteTurns }) => userWriteTurns.run(BUSY, () => opened));
    const longWait = long.userWriteTurns.run(BUSY, async () => 'written');
    expect(await rejectionOf(short.userWriteTurns.run(BUSY, async () => 'written'))).toEqual(serverBusy);
    release();
    expect(await longWait).toBe('written');
    await Promise.all(running);
    await Promise.all([short.destroy(), long.destroy()]);
  });

  it('줄이 없는 마이그레이션 DB는 저장소에 넘길 수 없다', async () => {
    const db = createPostgresMigrationDatabase({ url: pgAppTestUrl, timeouts: TIMEOUTS, logger: silentLogger });
    // @ts-expect-error
    expect(() => new SqlTaskStore(db, 1)).not.toThrow();
    // @ts-expect-error
    expect(() => new SqlProjectStore(db, 1)).not.toThrow();
    await db.destroy();
  });
});

describe('한 사용자의 쓰기가 몰릴 때의 연결 풀 (PostgreSQL)', () => {
  const pools: Kysely<DatabaseSchema>[] = [];

  function openPod({ tasksPerUser, projectsPerUser } = DEFAULT_USER_QUOTAS) {
    const db = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 2, timeouts: TIMEOUTS, logger: silentLogger });
    pools.push(db);
    return { tasks: new SqlTaskStore(db, tasksPerUser), projects: new SqlProjectStore(db, projectsPerUser) };
  }

  beforeEach(async () => {
    const db = await testDatabase();
    for (const id of [BUSY, OTHER]) {
      await db
        .insertInto('users')
        .values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' })
        .execute();
    }
  });
  afterEach(async () => {
    await Promise.all(pools.splice(0).map((db) => db.destroy()));
  });

  async function whileBusyIsLocked<T>(run: (owner: Kysely<DatabaseSchema>) => Promise<T>): Promise<T> {
    const owner = await ownerDatabase();
    return owner.transaction().execute(async (elsewhere) => {
      await sql`select pg_advisory_xact_lock(hashtext(${BUSY}))`.execute(elsewhere);
      return run(owner);
    });
  }

  const statuses = async (writes: Promise<PromiseSettledResult<unknown>[]>) => (await writes).map(({ status }) => status);

  it('업무와 프로젝트의 생성·수정·삭제를 합쳐 연결 하나만 쥐어, 다른 사용자가 읽고 쓴다', async () => {
    const { tasks, projects } = openPod();
    const [edited, removed] = [await tasks.create({ ...TASK, userId: BUSY }), await tasks.create({ ...TASK, userId: BUSY })];
    const { crowd } = await whileBusyIsLocked(async (owner) => {
      const crowd = Promise.allSettled([
        tasks.create({ ...TASK, userId: BUSY }),
        projects.create({ userId: BUSY, name: '몰린 쓰기', color: 'blue' }),
        tasks.update({ userId: BUSY, id: edited.id, patch: { status: 'done' } }),
        tasks.remove({ userId: BUSY, id: removed.id }),
      ]);
      await waitForLockWaiters(owner, 1);
      const created = await tasks.create({ ...TASK, userId: OTHER });
      expect(await tasks.findById({ userId: OTHER, id: created.id })).toEqual(created);
      return { crowd };
    });
    expect(await statuses(crowd)).toEqual(Array(4).fill('fulfilled'));
  });

  it('Pod가 둘이면 둘 다 DB 잠금을 기다린 뒤에 쿼터를 센다', async () => {
    const quotas = { tasksPerUser: 1, projectsPerUser: 1 };
    const pods = [openPod(quotas), openPod(quotas)];
    const { writes } = await whileBusyIsLocked(async (owner) => {
      const writes = Promise.allSettled(pods.map(({ tasks }) => tasks.create({ ...TASK, userId: BUSY })));
      await waitForLockWaiters(owner, 2);
      return { writes };
    });
    const rejections = (await writes).flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
    expect(rejections).toEqual([new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED)]);
  });
});
