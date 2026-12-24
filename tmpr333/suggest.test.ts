import { describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import { InMemorySyncCounter, InMemoryProjectStore, InMemoryTaskStore, InMemoryTombstonePruner } from '#bff/modules/task/adapters/memory';
import { SqlTaskStore, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import { currentSyncSeq } from '#bff/platform/db/sync';
import { testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';

const USER = '00000000-0000-7000-8000-00000000000a';
const INPUT = { userId: USER, title: 'x', projectId: null, date: '2026-07-04', startAt: '09:00', durationMin: 30 } as const;
const openSql = async () => {
  const db = await testDatabase();
  await db.insertInto('users').values({ id: USER, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
  return db;
};

it('제안: 다른 Pod가 지우는 사이에 온 삭제는 그 커밋을 기다렸다가 아무것도 바꾸지 않는다', async () => {
  const db = await openSql();
  const tasks = new SqlTaskStore(db, 10);
  const { id } = await tasks.create(INPUT);
  const first = await db.startTransaction().execute();
  await sql`select pg_advisory_xact_lock(hashtext(${USER}))`.execute(first);
  const late = tasks.remove({ userId: USER, id });
  await waitForLockWaiters(db, 1);
  await first.updateTable('sync_counters').set({ seq: 2 }).where('user_id', '=', USER).execute();
  await first.updateTable('tasks').set({ deleted_at: new Date(), sync_seq: 2, version: 2 }).where('id', '=', id).execute();
  await first.commit().execute();
  await late;
  expect(await currentSyncSeq(db, USER)).toBe(2);
  expect(await tasks.changesSince({ userId: USER, cursor: 0, upTo: 9 })).toMatchObject([{ id, syncSeq: 2, version: 2, deleted: true }]);
});

describe('제안: 다시 지워도 tombstone의 정리 시각이 늦춰지지 않는다', () => {
  const check = async (tasks: InMemoryTaskStore | SqlTaskStore, pruner: InMemoryTombstonePruner | SqlTombstonePruner) => {
    const { id } = await tasks.create(INPUT);
    await tasks.remove({ userId: USER, id });
    await Bun.sleep(5);
    const between = new Date();
    await Bun.sleep(5);
    await tasks.remove({ userId: USER, id });
    expect((await pruner.pruneTombstones({ deletedBefore: between, limit: 10 })).tasks).toBe(1);
  };
  it('sql', async () => { const db = await openSql(); await check(new SqlTaskStore(db, 10), new SqlTombstonePruner(db)); });
  it('memory', async () => { const counter = new InMemorySyncCounter(); const tasks = new InMemoryTaskStore(counter); await check(tasks, new InMemoryTombstonePruner(tasks, new InMemoryProjectStore(counter))); });
});
