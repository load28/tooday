import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { type Kysely, sql } from 'kysely';
import { SqlProjectStore, SqlTaskStore } from '#bff/modules/task/adapters/sql';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgAppTestUrl, testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';
import { createUserWriteTurns } from '#bff/platform/db/user-write-turns';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { rejectionOf, silentLogger } from '#bff/platform/testing';

const serverBusy = new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);

describe('createUserWriteTurns', () => {
  it('같은 사용자는 온 순서대로 하나씩, 다른 사용자는 기다리지 않고 쓴다', async () => {
    const turns = createUserWriteTurns({ maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const started: string[] = [];
    const write = (name: string, until?: Promise<void>) => async () => {
      started.push(name);
      await until;
      return name;
    };
    const all = [
      turns.run('a', write('a1', opened)),
      turns.run('a', write('a2')),
      turns.run('a', write('a3')),
      turns.run('b', write('b1')),
    ];
    await Bun.sleep(0);
    expect(started).toEqual(['a1', 'b1']);
    open();
    expect(await Promise.all(all)).toEqual(['a1', 'a2', 'a3', 'b1']);
    expect(started).toEqual(['a1', 'b1', 'a2', 'a3']);
  });

  it('앞의 쓰기가 끝난 뒤에 온 쓰기도 지금 도는 쓰기를 기다린다', async () => {
    const turns = createUserWriteTurns({ maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const first = turns.run('a', async () => 'a1');
    const second = turns.run('a', () => opened);
    expect(await first).toBe('a1');
    let started = false;
    const third = turns.run('a', async () => {
      started = true;
    });
    await Bun.sleep(0);
    expect(started).toBe(false);
    open();
    await Promise.all([second, third]);
    expect(started).toBe(true);
  });

  it('시작하자마자 던진 쓰기가 섞여도 한 사용자의 둘이 함께 돌지 않는다', async () => {
    const turns = createUserWriteTurns({ maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const throwing = () => {
      throw new Error('boom');
    };
    const first = turns.run('a', async () => 'a1');
    const failed = Promise.allSettled([turns.run('a', throwing), turns.run('a', throwing)]);
    await first;
    const running = turns.run('a', () => opened);
    await failed;
    let started = false;
    const last = turns.run('a', async () => {
      started = true;
    });
    await Bun.sleep(0);
    expect(started).toBe(false);
    open();
    await Promise.all([running, last]);
    expect(started).toBe(true);
    expect(turns.userCount).toBe(0);
  });

  it('차례를 maxWaitMs까지 얻지 못하면 SERVER_BUSY이고 쓰기를 시작하지 않는다', async () => {
    const turns = createUserWriteTurns({ maxWaitMs: 20 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const first = turns.run('a', () => opened);
    let started = false;
    const late = turns.run('a', async () => {
      started = true;
    });
    expect(await rejectionOf(late)).toEqual(serverBusy);
    open();
    await first;
    expect(await turns.run('a', async () => 'next')).toBe('next');
    expect(started).toBe(false);
  });

  it('쓰기가 실패하면 그 오류를 그대로 던지고 다음 차례로 넘어간다', async () => {
    const turns = createUserWriteTurns({ maxWaitMs: 1_000 });
    const failure = new Error('boom');
    const failed = rejectionOf(turns.run('a', () => Promise.reject(failure)));
    const next = turns.run('a', async () => 'next');
    expect(await failed).toBe(failure);
    expect(await next).toBe('next');
  });

  it('쓰기가 모두 끝난 사용자의 줄은 남기지 않는다', async () => {
    const turns = createUserWriteTurns({ maxWaitMs: 1_000 });
    const { promise: opened, resolve: open } = Promise.withResolvers<void>();
    const writes = [turns.run('a', () => opened), turns.run('a', async () => {}), turns.run('b', async () => {})];
    expect(turns.userCount).toBe(2);
    open();
    await Promise.all(writes);
    expect(turns.userCount).toBe(0);
  });
});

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
    expect(() => new SqlTaskStore(db)).not.toThrow();
    // @ts-expect-error
    expect(() => new SqlProjectStore(db)).not.toThrow();
    await db.destroy();
  });
});

describe('한 사용자의 쓰기가 몰릴 때의 연결 풀 (PostgreSQL)', () => {
  const pools: Kysely<DatabaseSchema>[] = [];

  function openPod(quota?: number) {
    const db = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 2, timeouts: TIMEOUTS, logger: silentLogger });
    pools.push(db);
    return { tasks: new SqlTaskStore(db, quota), projects: new SqlProjectStore(db, quota) };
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
    const pods = [openPod(1), openPod(1)];
    const { writes } = await whileBusyIsLocked(async (owner) => {
      const writes = Promise.allSettled(pods.map(({ tasks }) => tasks.create({ ...TASK, userId: BUSY })));
      await waitForLockWaiters(owner, 2);
      return { writes };
    });
    const rejections = (await writes).flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
    expect(rejections).toEqual([new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED)]);
  });
});
