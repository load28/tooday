import { expect, it } from 'bun:test';
import type { KyselyPlugin } from 'kysely';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { testDatabase } from '#bff/platform/db/testing';

const USER = '00000000-0000-7000-8000-00000000000a';
const PROJECT = '00000000-0000-7000-8000-0000000000b1';
const DELETED_PROJECT = '00000000-0000-7000-8000-0000000000b2';
const TASK = '00000000-0000-7000-8000-0000000000c1';
const DELETED_TASK = '00000000-0000-7000-8000-0000000000c2';
const TASK_INPUT = { userId: USER, projectId: PROJECT, date: '2026-07-04', startAt: '09:00', durationMin: 30 };

function afterEveryQuery(write: () => Promise<unknown>): KyselyPlugin {
  return {
    transformQuery: ({ node }) => node,
    transformResult: async ({ result }) => {
      await write();
      return result;
    },
  };
}

async function setup() {
  const db = await testDatabase();
  const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
  const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser);
  const pruner = new SqlTombstonePruner(db);

  await db.insertInto('users').values({ id: USER, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
  await projects.create({ userId: USER, id: PROJECT, name: '앱', color: 'blue' });
  await tasks.create({ ...TASK_INPUT, id: TASK, title: '읽기 전' });
  await tasks.create({ ...TASK_INPUT, id: DELETED_TASK, title: '지운 일' });
  await tasks.remove({ userId: USER, id: DELETED_TASK });
  await projects.create({ userId: USER, id: DELETED_PROJECT, name: '지운 앱', color: 'blue' });
  await db.updateTable('projects').set({ deleted_at: new Date() }).where('id', '=', DELETED_PROJECT).execute();

  const writeEverything = async () => {
    await tasks.update({ userId: USER, id: TASK, patch: { title: '읽는 사이' } });
    await projects.create({ userId: USER, name: '읽는 사이', color: 'mint' });
    await pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 1_000), limit: 10 });
  };
  return {
    undisturbed: new SqlTaskSyncReader(db),
    disturbed: new SqlTaskSyncReader(db.withPlugin(afterEveryQuery(writeEverything))),
  };
}

const READS: [string, (reader: SqlTaskSyncReader) => Promise<unknown>][] = [
  [
    'snapshot(range)',
    (reader) => reader.snapshot({ userId: USER, scope: { kind: 'range', from: '2026-07-01', to: '2026-07-07' } }),
  ],
  ['snapshot(project)', (reader) => reader.snapshot({ userId: USER, scope: { kind: 'project', projectId: PROJECT } })],
  ['snapshot(task)', (reader) => reader.snapshot({ userId: USER, scope: { kind: 'task', id: TASK } })],
  ['snapshot(projects)', (reader) => reader.snapshot({ userId: USER, scope: { kind: 'projects' } })],
  ['range', (reader) => reader.range({ userId: USER, from: '2026-07-01', to: '2026-07-07' })],
  ['changes', (reader) => reader.changes({ userId: USER, cursor: 1 })],
  ['changes(다음 페이지가 있음)', (reader) => reader.changes({ userId: USER, cursor: 1, limit: 1 })],
  ['changes(마지막 페이지)', (reader) => reader.changes({ userId: USER, cursor: 1, limit: 3 })],
];

it.each(READS)('%s: 쿼리마다 그 뒤에 다른 쓰기가 끝나도 읽기 시작한 때의 답을 준다', async (_, read) => {
  const { undisturbed, disturbed } = await setup();
  const before = await read(undisturbed);

  expect(await read(disturbed)).toEqual(before);
  expect(await read(undisturbed).catch((error: unknown) => error)).not.toEqual(before);
});
