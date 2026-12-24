// @ts-nocheck
import { expect, it } from 'bun:test';
import { sql } from 'kysely';
import { SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import { ownerDatabase, testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';
const USER = '00000000-0000-7000-8000-00000000000a';
const T = { userId: USER, title: 'x', projectId: null, date: '2026-07-04', startAt: '09:00', durationMin: 30 };
async function setup() {
  const db = await testDatabase(); const owner = await ownerDatabase();
  await db.insertInto('users').values({ id: USER, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
  const hold = async (table) => { const trx = await owner.startTransaction().execute(); await sql`lock table ${sql.table(table)} in access exclusive mode`.execute(trx); return () => trx.commit().execute(); };
  return { db, hold, tasks: new SqlTaskStore(db, 100), sync: new SqlTaskSyncReader(db), pruner: new SqlTombstonePruner(db) };
}
it('SNAP range: the cursor never passes a task saved while reading', async () => {
  const { db, hold, tasks, sync } = await setup(); const t = await tasks.create(T);
  const release = await hold('projects');
  const reading = sync.range({ userId: USER, from: '2026-07-01', to: '2026-07-31' });
  await waitForLockWaiters(db, 1);
  await tasks.update({ userId: USER, id: t.id, patch: { title: 'y' } });
  await release();
  const got = await reading;
  expect({ title: got.tasks[0].title, cursor: got.cursor }).toEqual({ title: 'x', cursor: 1 });
}, 20_000);
it('SNAP changes: a tombstone pruned while reading is still delivered', async () => {
  const { db, hold, tasks, sync } = await setup(); const t = await tasks.create(T); await tasks.remove({ userId: USER, id: t.id });
  const release = await hold('sync_counters');
  const reading = sync.changes({ userId: USER, cursor: 1 });
  await waitForLockWaiters(db, 1);
  const owner = await ownerDatabase();
  await sql`with d as (delete from tasks where id=${t.id}) update users set sync_pruned_seq=2 where id=${USER}`.execute(owner);
  await release();
  const got = await reading;
  expect({ n: got.tasks.length, cursor: got.cursor }).toEqual({ n: 1, cursor: 2 });
}, 20_000);
