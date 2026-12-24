import { describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import { SqlTaskReader, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { TASK_INPUT, USER_A } from '#bff/modules/task/adapters/stores.fixture';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';

it('다른 Pod가 지우는 사이에 온 remove는 그 삭제를 보고 아무것도 바꾸지 않는다 (sql, T317)', async () => {
  const db = await testDatabase();
  await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
  const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
  const task = await tasks.create(TASK_INPUT); // seq 1
  const first = await db.startTransaction().execute();
  await sql`select pg_advisory_xact_lock(hashtext(${USER_A}))`.execute(first);
  const late = tasks.remove({ userId: USER_A, id: task.id });
  await waitForLockWaiters(db, 1);
  await first.updateTable('tasks').set({ deleted_at: new Date(), sync_seq: 2, version: 2 }).where('id', '=', task.id).execute();
  await first.updateTable('sync_counters').set({ seq: 2 }).where('user_id', '=', USER_A).execute();
  await first.commit().execute();

  await late;
  expect(await new SqlTaskSyncReader(db).changes({ userId: USER_A, cursor: 1 })).toEqual({
    tasks: [{ ...task, version: 2, syncSeq: 2, deleted: true }],
    projects: [],
    cursor: 2,
    hasMore: false,
  });
});

describe('밀린 일 — 목록과 전체 개수를 쿼리 하나로 (sql)', () => {
  it('listOverdue는 limit개 목록과 limit 무관 전체 개수를 한 쿼리로 읽는다', async () => {
    const db = await testDatabase();
    await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
    const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
    await tasks.create({ ...TASK_INPUT, date: '2026-07-01' });
    await tasks.create({ ...TASK_INPUT, date: '2026-07-02' });
    const queries: string[] = [];
    const counted = db.withPlugin({
      transformQuery: ({ node }) => {
        queries.push(node.kind);
        return node;
      },
      transformResult: async ({ result }) => result,
    });

    const overdue = await new SqlTaskReader(counted).listOverdue({ userId: USER_A, before: '2026-07-06', limit: 1 });

    expect(overdue.tasks.map((task) => task.date)).toEqual(['2026-07-01']);
    expect(overdue.count).toBe(2);
    expect(queries).toEqual(['SelectQueryNode']);
  });
});
