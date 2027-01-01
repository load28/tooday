import type { Project, Task, TaskChange, TaskScope, TaskSnapshotResponse } from '@tooday/shared';
import { describe, expect, it } from 'vitest';
import { matchesScope } from '@/entities/task/scope';
import { byVersion, createSourceRows } from '@/entities/task/source-rows';

const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const first: Task = {
  id: 't1',
  projectId: null,
  title: '회의',
  date: '2026-09-16',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 1,
};
const moved: Task = { ...first, date: '2026-09-23', version: 2 };
const project: Project = { id: 'p1', name: '집', color: 'blue' };

const toChange = (task: Task): TaskChange => ({ ...task, syncSeq: task.version, deleted: false });
const snapshot = (cursor: number, held: { tasks?: Task[]; projects?: Project[] } = {}): TaskSnapshotResponse => ({
  tasks: [],
  projects: [],
  cursor,
  ...held,
});
const sink = { begin: () => {}, write: () => {}, commit: () => true as const };

function holdingWeek(seed: Task[] = []) {
  const rows = createSourceRows({ loadedScopes: () => [week], acceptsNew: (task) => matchesScope(task, week) });
  rows.tasks.attach(sink, seed.map(byVersion));
  rows.projects.attach(sink);
  return {
    rows,
    pull: (...tasks: Task[]) => rows.applyDelta({ tasks: tasks.map(toChange), projects: [] }),
    answer: (...tasks: Task[]) => rows.applySnapshots([snapshot(1, { tasks })], { tasks: [], projects: [] }),
    resync: (...snapshots: TaskSnapshotResponse[]) => rows.applySnapshots(snapshots, rows.heldIn([week])),
  };
}

describe('이미 들은 것보다 옛 답은 업무를 되살리지 않는다 (T333)', () => {
  it('받아 둔 적 없는 업무가 범위 밖으로 옮겨졌다고 들었으면, 옮기기 전에 읽은 답으로 넣지 않는다', async () => {
    const { rows, pull, answer } = holdingWeek();
    await pull(moved);
    await answer(first);
    expect(rows.tasks.refs()).toEqual([]);
  });

  it('범위 밖에서 들은 업무도 그 업무가 있는 범위의 답이 같은 버전으로 오면 넣는다', async () => {
    const { rows, pull, answer } = holdingWeek();
    await pull(moved);
    await answer(moved);
    expect(rows.tasks.refs()).toEqual([{ id: 't1', stamp: 2 }]);
  });

  it('받아 둔 업무는 범위 밖으로 옮겨졌다는 델타도 받는다', async () => {
    const { rows, pull } = holdingWeek([first]);
    await pull(moved);
    expect(rows.tasks.refs()).toEqual([{ id: 't1', stamp: 2 }]);
  });

  it('새 답에 없어 뺀 업무를 그보다 옛 답이 되살리지 않고, 같은 버전은 다시 받는다', async () => {
    const edited: Task = { ...first, title: '회고', version: 2 };
    const { rows, answer, resync } = holdingWeek([edited]);
    await resync(snapshot(3));
    await answer(first);
    expect(rows.tasks.refs()).toEqual([]);
    await answer(edited);
    expect(rows.tasks.refs()).toEqual([{ id: 't1', stamp: 2 }]);
  });
});

describe('프로젝트는 답의 커서로 앞뒤를 안다 (T333)', () => {
  it('프로젝트를 만들기 전에 읽은 답에 없다고 빼지 않는다', async () => {
    const { rows, resync } = holdingWeek();
    await resync(snapshot(100, { projects: [project] }));
    await resync(snapshot(80), snapshot(85));
    expect(rows.projects.refs()).toEqual([{ id: 'p1', stamp: 100 }]);
  });

  it('더 새 답이 하나라도 있으면 어느 답에도 없는 프로젝트를 빼고, 그보다 옛 답으로 되살리지 않는다', async () => {
    const { rows, resync } = holdingWeek();
    await resync(snapshot(85, { projects: [project] }));
    await resync(snapshot(80), snapshot(90));
    expect(rows.projects.refs()).toEqual([]);
    await resync(snapshot(84, { projects: [project] }));
    expect(rows.projects.refs()).toEqual([]);
  });
});
