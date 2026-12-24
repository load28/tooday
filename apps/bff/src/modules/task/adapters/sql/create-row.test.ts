import { describe, expect, it } from 'bun:test';
import type { Kysely } from 'kysely';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { TASK_INPUT, USER_A, USER_B } from '#bff/modules/task/adapters/stores.fixture';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { currentSyncSeq } from '#bff/platform/db/sync';
import { testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { orderKeyAfter } from '#bff/platform/ordering';
import { rejectionOf } from '#bff/platform/testing';

const RACED_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';

const RACED_CREATES = [
  {
    kind: '태스크',
    notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND,
    insertFirst: (trx: Kysely<DatabaseSchema>) =>
      trx
        .insertInto('tasks')
        .values({
          id: RACED_ID,
          user_id: USER_A,
          title: '먼저',
          date: '2026-07-04',
          start_at: '09:00',
          duration_min: 30,
          status: 'todo',
          position: 'a0',
          sync_seq: 1,
        })
        .execute(),
    create: (db: RequestDatabase, name: string) =>
      new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser).create({ ...TASK_INPUT, userId: USER_B, id: RACED_ID, title: name }),
    rows: (db: Kysely<DatabaseSchema>) => db.selectFrom('tasks').select(['user_id as userId', 'title as name']).execute(),
  },
  {
    kind: '프로젝트',
    notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND,
    insertFirst: (trx: Kysely<DatabaseSchema>) =>
      trx
        .insertInto('projects')
        .values({ id: RACED_ID, user_id: USER_A, name: '먼저', color: 'blue', position: 'a0', sync_seq: 1 })
        .execute(),
    create: (db: RequestDatabase, name: string) =>
      new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser).create({ userId: USER_B, id: RACED_ID, name, color: 'blue' }),
    rows: (db: Kysely<DatabaseSchema>) => db.selectFrom('projects').select(['user_id as userId', 'name']).execute(),
  },
];

describe.each(RACED_CREATES)('두 사용자가 같은 ID로 동시에 만들기 — $kind (sql)', ({ notFound, insertFirst, create, rows }) => {
  async function open() {
    const db = await testDatabase();
    for (const id of [USER_A, USER_B]) {
      await db
        .insertInto('users')
        .values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' })
        .execute();
    }
    return db;
  }

  it('먼저 넣은 쪽이 커밋하면 늦은 쪽은 NOT_FOUND이고 seq를 쓰지 않는다', async () => {
    const db = await open();
    const first = await db.startTransaction().execute();
    await insertFirst(first);
    const late = rejectionOf(create(db, '나중'));
    await waitForLockWaiters(db, 1);
    await first.commit().execute();

    expect(await late).toMatchObject(new DomainError(notFound));
    expect(await rows(db)).toEqual([{ userId: USER_A, name: '먼저' }]);
    expect(await currentSyncSeq(db, USER_B)).toBe(0);
  });

  it('먼저 넣은 쪽이 되돌리면 늦은 쪽이 그 ID로 만든다', async () => {
    const db = await open();
    const first = await db.startTransaction().execute();
    await insertFirst(first);
    const late = create(db, '나중');
    await waitForLockWaiters(db, 1);
    await first.rollback().execute();

    await late;
    expect(await rows(db)).toEqual([{ userId: USER_B, name: '나중' }]);
    expect(await currentSyncSeq(db, USER_B)).toBe(1);
  });

  it('ID가 아닌 제약을 어기면 NOT_FOUND로 바꾸지 않고 DB 오류를 그대로 던진다', async () => {
    const db = await open();
    expect(await rejectionOf(create(db, ''))).toMatchObject({ code: '23514' });
    expect(await rows(db)).toEqual([]);
  });
});

describe('새 행의 자리(position) (sql)', () => {
  it.each(['tasks', 'projects'] as const)('%s의 새 행은 그 유저가 그 표에 둔 마지막 행 뒤에 붙는다', async (table) => {
    const db = await testDatabase();
    for (const id of [USER_A, USER_B]) {
      await db
        .insertInto('users')
        .values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' })
        .execute();
    }
    const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
    const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser);
    const create = {
      tasks: (userId: string) => tasks.create({ ...TASK_INPUT, userId }),
      projects: (userId: string) => projects.create({ userId, name: '계획', color: 'blue' }),
    };
    await create[table](USER_B);
    await create[table === 'tasks' ? 'projects' : 'tasks'](USER_A);
    await create[table](USER_A);
    await create[table](USER_A);
    await create[table](USER_A);

    const rows = await db.selectFrom(table).select('position').where('user_id', '=', USER_A).orderBy('sync_seq').execute();
    const first = orderKeyAfter(null);
    const second = orderKeyAfter(first);
    expect(rows.map(({ position }) => position)).toEqual([first, second, orderKeyAfter(second)]);
  });
});

describe('사용자당 상한을 빠뜨린 저장소 (sql)', () => {
  it('타입 오류다', async () => {
    const db = await testDatabase();
    // @ts-expect-error
    expect(new SqlTaskStore(db)).toBeDefined();
    // @ts-expect-error
    expect(new SqlProjectStore(db)).toBeDefined();
  });
});

describe('지워진 프로젝트의 ID로 다시 만들기 (sql)', () => {
  it('주인에게도 다른 사용자에게도 PROJECT_NOT_FOUND이고 새 행을 만들지 않는다', async () => {
    const db = await testDatabase();
    await db
      .insertInto('users')
      .values([
        { id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' },
        { id: USER_B, email: 'b@tooday.app', name: 'b', password_hash: 'x' },
      ])
      .execute();
    const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser);
    const input = { userId: USER_A, id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b', name: '계획', color: 'blue' } as const;
    await projects.create(input);
    await db.updateTable('projects').set({ deleted_at: new Date() }).where('id', '=', input.id).execute();
    const taskSync = new SqlTaskSyncReader(db);
    const before = await taskSync.changes({ userId: USER_A, cursor: 0 });
    for (const userId of [USER_A, USER_B]) {
      await expect(projects.create({ ...input, userId })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND),
      );
    }
    expect(await projects.listByUser(USER_A)).toEqual([]);
    expect(await taskSync.changes({ userId: USER_A, cursor: 0 })).toEqual(before);
  });
});
