import { expect, it } from 'bun:test';
import type { TaskScope } from '@tooday/shared';
import {
  InMemoryProjectStore,
  InMemoryTaskDatabase,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
} from '#bff/modules/task/adapters/memory';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';

const USER = '00000000-0000-7000-8000-00000000000a';
const WEEK = { from: '2026-07-01', to: '2026-07-07' };

async function setup() {
  const db = new InMemoryTaskDatabase();
  const tasks = new InMemoryTaskStore(db, DEFAULT_USER_QUOTAS);
  const projects = new InMemoryProjectStore(db, DEFAULT_USER_QUOTAS);
  const { project } = await projects.create({ userId: USER, name: '앱', color: 'blue' });
  const input = { userId: USER, projectId: project.id, date: '2026-07-04', startAt: '09:00', durationMin: 30 };
  const { id: taskId } = await tasks.create({ ...input, title: '읽기 전' });
  const writeEverything = () =>
    Promise.all([
      tasks.update({ userId: USER, id: taskId, patch: { title: '읽는 사이' } }),
      projects.create({ userId: USER, name: '읽는 사이', color: 'mint' }),
    ]);
  return { projectId: project.id, taskId, reader: new InMemoryTaskSyncReader(db), writeEverything };
}

type Read = (stores: Awaited<ReturnType<typeof setup>>) => Promise<unknown>;

const SNAPSHOT_READS: Record<TaskScope['kind'], Read> = {
  range: ({ reader }) => reader.snapshot({ userId: USER, scope: { kind: 'range', ...WEEK } }),
  project: ({ reader, projectId }) => reader.snapshot({ userId: USER, scope: { kind: 'project', projectId } }),
  task: ({ reader, taskId }) => reader.snapshot({ userId: USER, scope: { kind: 'task', id: taskId } }),
  projects: ({ reader }) => reader.snapshot({ userId: USER, scope: { kind: 'projects' } }),
};

const READS: [string, Read][] = [
  ...Object.entries(SNAPSHOT_READS).map(([kind, read]): [string, Read] => [`snapshot(${kind})`, read]),
  ['changes', ({ reader }) => reader.changes({ userId: USER, cursor: 1 })],
  ['changes(limit)', ({ reader }) => reader.changes({ userId: USER, cursor: 1, limit: 1 })],
];

it.each(READS)('%s: 읽기를 부른 바로 뒤에 쓰기가 끝나도 읽기 시작한 때의 답을 준다', async (_, read) => {
  const stores = await setup();
  const before = await read(stores);

  const reading = read(stores);
  await stores.writeEverything();

  expect(await reading).toEqual(before);
  expect(await read(stores)).not.toEqual(before);
});
