import type { Project, Task } from '@tooday/shared';
import { describe, expect, it } from 'vitest';
import { createProjectSink, createTaskSink, type SinkWriter } from '@/entities/task/sync-sink';

const task: Task = {
  id: 't1',
  projectId: 'p1',
  title: '회의',
  date: '2026-09-16',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 2,
};
const project: Project = { id: 'p1', name: '앱', color: 'blue' };

/** begin/write/commit 호출을 순서대로 기록하는 가짜 sink. write는 `insert:t1`·`delete:t1` 형태로 남긴다. */
function fakeSink<T extends { id: string }>() {
  const calls: string[] = [];
  const sink = {
    begin: () => {
      calls.push('begin');
    },
    write: (message) => {
      calls.push('value' in message ? `${message.type}:${message.value.id}` : `delete:${message.key}`);
    },
    commit: () => {
      calls.push('commit');
      return true;
    },
  } as SinkWriter<T>;
  return { sink, calls };
}

function taskSetup() {
  const fake = fakeSink<Task>();
  const tasks = createTaskSink();
  tasks.attach(fake.sink);
  return { tasks, calls: fake.calls };
}

describe('태스크 sink', () => {
  it('처음 받은 행은 insert, 원본에 있던 행은 update로 쓴다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.apply([task]);
    await tasks.apply([{ ...task, version: 3 }]);
    expect(calls).toEqual(['begin', 'insert:t1', 'commit', 'begin', 'update:t1', 'commit']);
    expect(tasks.has('t1')).toBe(true);
  });

  it('마지막 수신보다 낮거나 같은 version은 무시하고 트랜잭션도 열지 않는다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.apply([task]);
    calls.length = 0;
    await tasks.apply([task, { ...task, version: 1 }]);
    expect(calls).toEqual([]);
  });

  it('한 번에 받은 행 중 새로운 것만 한 트랜잭션으로 쓴다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.apply([task]);
    calls.length = 0;
    await tasks.apply([
      { ...task, version: 1 },
      { ...task, id: 't2' },
    ]);
    expect(calls).toEqual(['begin', 'insert:t2', 'commit']);
  });

  it('삭제 표식의 version을 기억해 이후 낮은 version의 부활을 막는다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.apply([task]);
    await tasks.remove('t1', 5);
    await tasks.apply([{ ...task, version: 4 }]);
    expect(calls).toEqual(['begin', 'insert:t1', 'commit', 'begin', 'delete:t1', 'commit']);
    expect(tasks.has('t1')).toBe(false);
    await tasks.apply([{ ...task, version: 6 }]);
    expect(calls.slice(-3)).toEqual(['begin', 'insert:t1', 'commit']);
  });

  it('원본에 없는 키의 삭제는 쓰지 않지만 표식은 기억한다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.remove('t1', 3);
    expect(calls).toEqual([]);
    await tasks.apply([task]);
    expect(calls).toEqual([]);
  });

  it('낮거나 같은 version의 삭제는 무시한다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.apply([task]);
    await tasks.remove('t1', 2);
    expect(calls).toEqual(['begin', 'insert:t1', 'commit']);
    expect(tasks.has('t1')).toBe(true);
  });

  it('범위 해제 삭제는 version 기억을 지워 같은 version도 다시 받는다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.apply([task]);
    await tasks.evict(['t1', 'missing']);
    expect(calls).toEqual(['begin', 'insert:t1', 'commit', 'begin', 'delete:t1', 'commit']);
    calls.length = 0;
    await tasks.apply([task]);
    expect(calls).toEqual(['begin', 'insert:t1', 'commit']);
  });

  it('범위 해제할 키가 원본에 하나도 없어도 요청이 있으면 빈 트랜잭션을 커밋한다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.evict(['missing']);
    expect(calls).toEqual(['begin', 'commit']);
  });

  it('seed는 게이트 없이 insert하고 빈 배열도 빈 트랜잭션으로 커밋한다', async () => {
    const { tasks, calls } = taskSetup();
    tasks.seed([]);
    tasks.seed([task]);
    expect(calls).toEqual(['begin', 'commit', 'begin', 'insert:t1', 'commit']);
    calls.length = 0;
    await tasks.apply([task]);
    expect(calls).toEqual([]);
  });

  it('sink가 없거나 rows가 비면 begin을 호출하지 않는다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.apply([]);
    expect(tasks.evict([])).toBeUndefined();
    tasks.detach();
    expect(tasks.sink).toBeUndefined();
    await tasks.apply([task]);
    await tasks.remove('t1', 9);
    expect(tasks.evict(['t1'])).toBeUndefined();
    tasks.seed([task]);
    expect(calls).toEqual([]);
  });

  it('detach는 키와 version 기억을 모두 지운다', async () => {
    const { tasks, calls } = taskSetup();
    await tasks.apply([task]);
    tasks.detach();
    const next = fakeSink<Task>();
    tasks.attach(next.sink);
    expect(tasks.sink).toBe(next.sink);
    expect(tasks.has('t1')).toBe(false);
    await tasks.apply([task]);
    expect(next.calls).toEqual(['begin', 'insert:t1', 'commit']);
    expect(calls).toEqual(['begin', 'insert:t1', 'commit']);
  });
});

describe('프로젝트 sink', () => {
  function setup() {
    const fake = fakeSink<Project>();
    const projects = createProjectSink();
    projects.attach(fake.sink);
    return { projects, calls: fake.calls };
  }

  it('syncSeq가 마지막 이상이면 받아들이고 낮으면 무시한다', async () => {
    const { projects, calls } = setup();
    await projects.apply([project], 5);
    await projects.apply([{ ...project, name: '같은 seq' }], 5);
    await projects.apply([{ ...project, name: '낮은 seq' }], 4);
    expect(calls).toEqual(['begin', 'insert:p1', 'commit', 'begin', 'update:p1', 'commit']);
  });

  it('seq 0도 처음 받은 행이면 받아들인다', async () => {
    const { projects, calls } = setup();
    await projects.apply([project], 0);
    expect(calls).toEqual(['begin', 'insert:p1', 'commit']);
  });

  it('삭제는 seq >= 마지막이면 표식을 기억하고, 원본에 있을 때만 쓴다', async () => {
    const { projects, calls } = setup();
    await projects.apply([project], 3);
    await projects.remove('p1', 2);
    expect(projects.has('p1')).toBe(true);
    await projects.remove('p1', 3);
    expect(projects.has('p1')).toBe(false);
    await projects.remove('p1', 4);
    await projects.apply([project], 3);
    expect(calls).toEqual(['begin', 'insert:p1', 'commit', 'begin', 'delete:p1', 'commit']);
  });

  it('seed는 주어진 seq를 기억해 그보다 낮은 변경을 막는다', async () => {
    const { projects, calls } = setup();
    projects.seed([project], 7);
    await projects.apply([project], 6);
    expect(calls).toEqual(['begin', 'insert:p1', 'commit']);
    expect(projects.keys()).toEqual(['p1']);
  });

  it('evict는 seq 기억을 지워 낮은 seq도 다시 받는다', async () => {
    const { projects, calls } = setup();
    await projects.apply([project], 7);
    await projects.evict(projects.keys());
    await projects.apply([project], 1);
    expect(calls).toEqual(['begin', 'insert:p1', 'commit', 'begin', 'delete:p1', 'commit', 'begin', 'insert:p1', 'commit']);
  });
});
