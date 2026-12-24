import { describe, expect, it } from 'bun:test';
import { SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { TASK_INPUT, USER_A } from '#bff/modules/task/adapters/stores.fixture';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { testDatabase } from '#bff/platform/db/testing';

describe('델타 페이지 — 한 쓰기가 여러 행에 같은 seq를 찍은 경우 (sql)', () => {
  it('같은 seq의 행들은 한 페이지에 함께 오고 limit은 seq 수로 센다', async () => {
    const db = await testDatabase();
    await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
    const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
    const taskSync = new SqlTaskSyncReader(db);
    const a = await tasks.create(TASK_INPUT); // seq 1
    const b = await tasks.create(TASK_INPUT); // seq 2 → 1
    const c = await tasks.create(TASK_INPUT); // seq 3 → 2
    await db.updateTable('tasks').set({ sync_seq: 1 }).where('id', '=', b.id).execute();
    await db.updateTable('tasks').set({ sync_seq: 2 }).where('id', '=', c.id).execute();

    const first = await taskSync.changes({ userId: USER_A, cursor: 0, limit: 1 });
    expect(first.tasks.map((task) => task.id).sort()).toEqual([a.id, b.id].sort());
    expect(first).toMatchObject({ cursor: 1, hasMore: true });
    const rest = await taskSync.changes({ userId: USER_A, cursor: first.cursor, limit: 1 });
    expect(rest).toMatchObject({ tasks: [{ id: c.id }], cursor: 3, hasMore: false });
  });
});
