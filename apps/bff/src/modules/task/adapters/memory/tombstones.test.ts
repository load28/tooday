import { expect, it } from 'bun:test';
import {
  InMemoryProjectStore,
  InMemoryTaskDatabase,
  InMemoryTaskStore,
  InMemoryTombstonePruner,
} from '#bff/modules/task/adapters/memory';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';

const USER = '00000000-0000-7000-8000-00000000000a';
const TASK = { userId: USER, title: '일', projectId: null, date: '2026-07-04', startAt: '09:00', durationMin: 30 };
const DELETED_BEFORE = new Date(10);

function setup() {
  const db = new InMemoryTaskDatabase();
  return {
    db,
    tasks: new InMemoryTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser),
    projects: new InMemoryProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser),
    pruner: new InMemoryTombstonePruner(db),
  };
}

it('살아 있는 태스크가 참조하는 프로젝트 tombstone만 남긴다', async () => {
  const { db, tasks, projects, pruner } = setup();
  const { project: referenced } = await projects.create({ userId: USER, name: '참조됨', color: 'blue' });
  const { project: orphan } = await projects.create({ userId: USER, name: '고아', color: 'mint' });
  await tasks.create({ ...TASK, projectId: referenced.id });
  const removed = await tasks.create({ ...TASK, projectId: orphan.id });
  await tasks.remove({ userId: USER, id: removed.id });
  for (const row of db.tables.projects.values()) row.deletedAt = 1;

  expect(await pruner.pruneTombstones({ deletedBefore: DELETED_BEFORE, limit: 10 })).toEqual({ tasks: 0, projects: 1 });
  expect([...db.tables.projects.keys()]).toEqual([referenced.id]);
});

it('정리 seq는 지운 태스크와 프로젝트의 seq 가운데 가장 큰 값이다', async () => {
  const { db, tasks, projects, pruner } = setup();
  await projects.create({ userId: USER, name: '먼저 만든 프로젝트', color: 'blue' });
  await tasks.create(TASK);
  for (const row of [...db.tables.projects.values(), ...db.tables.tasks.values()]) row.deletedAt = 1;

  expect(await pruner.pruneTombstones({ deletedBefore: DELETED_BEFORE, limit: 10 })).toEqual({ tasks: 1, projects: 1 });
  expect(db.prunedSyncSeq(USER)).toBe(db.currentSyncSeq(USER));
});

it('먼저 지운 tombstone부터 limit개만 정리한다', async () => {
  const { db, tasks, pruner } = setup();
  const newest = await tasks.create(TASK);
  const oldest = await tasks.create(TASK);
  const middle = await tasks.create(TASK);
  const deletedAtOf = new Map([
    [newest.id, 3],
    [oldest.id, 1],
    [middle.id, 2],
  ]);
  for (const row of db.tables.tasks.values()) row.deletedAt = deletedAtOf.get(row.id) ?? null;

  expect(await pruner.pruneTombstones({ deletedBefore: DELETED_BEFORE, limit: 2 })).toEqual({ tasks: 2, projects: 0 });
  expect([...db.tables.tasks.keys()]).toEqual([newest.id]);
});

it('기준 시각보다 먼저 지운 tombstone만 정리하고, 기준 시각에 지운 것은 남긴다', async () => {
  const { db, tasks, pruner } = setup();
  const before = await tasks.create(TASK);
  const atCutoff = await tasks.create(TASK);
  const cutoff = DELETED_BEFORE.getTime();
  for (const row of db.tables.tasks.values()) row.deletedAt = row.id === before.id ? cutoff - 1 : cutoff;

  expect(await pruner.pruneTombstones({ deletedBefore: DELETED_BEFORE, limit: 10 })).toEqual({ tasks: 1, projects: 0 });
  expect([...db.tables.tasks.keys()]).toEqual([atCutoff.id]);
});
