import { createLiveQueryCollection } from '@tanstack/react-db';
import {
  SYNC_CHANGES_LIMIT_MAX,
  type SyncChangesResponse,
  type Task,
  type TaskChange,
  type TaskScope,
  type TaskSnapshotResponse,
} from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import { SyncCursorExpiredError } from '@/entities/task/ports';
import { taskQuery } from '@/entities/task/queries';
import type { TaskServerCache } from '@/entities/task/server-cache';
import { deferred, make, project, seed, server, task, week } from '@/entities/task/server-cache.fixture';

describe('델타와 스냅샷을 원본에 넣는다', () => {
  it('델타의 태스크 삭제와 반영을 각각 한 번에 원본에 넣는다', async () => {
    const remote = server();
    for (const id of ['t2', 't3', 't4']) remote.rows.set(id, { ...task, id, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    const signal = new AbortController().signal;
    for (const id of ['t2', 't3']) await remote.transport.remove(id, signal);
    for (const id of ['t1', 't4']) await remote.transport.update({ id, patch: { title: '원격 변경' } }, signal);
    const batches: string[][] = [];
    const subscription = data.tasks.subscribeChanges(
      (changes) => batches.push(changes.map((change) => `${change.type}:${String(change.key)}`)),
      { includeInitialState: true },
    );
    batches.length = 0;
    try {
      await data.pull();
      expect(batches).toEqual([
        ['delete:t2', 'delete:t3'],
        ['update:t1', 'update:t4'],
      ]);
    } finally {
      subscription.unsubscribe();
    }
  });

  it('델타의 프로젝트 삭제와 반영을 각각 한 번에 원본에 넣는다', async () => {
    const remote = server();
    const others = ['p2', 'p3', 'p4'].map((id) => ({ ...project, id }));
    const snapshot = remote.transport.snapshot;
    remote.transport.snapshot = async (scope, signal) => ({ ...(await snapshot(scope, signal)), projects: [project, ...others] });
    const data = make(remote.transport);
    await data.preload(week);
    remote.transport.changes = async () => ({
      tasks: [],
      projects: [
        { ...project, name: '원격 변경', syncSeq: 2, deleted: false },
        { ...project, id: 'p2', syncSeq: 3, deleted: true },
        { ...project, id: 'p3', syncSeq: 4, deleted: true },
        { ...project, id: 'p4', name: '원격 변경', syncSeq: 5, deleted: false },
      ],
      cursor: 5,
      hasMore: false,
    });
    const batches: string[][] = [];
    const subscription = data.projects.subscribeChanges(
      (changes) => batches.push(changes.map((change) => `${change.type}:${String(change.key)}`)),
      { includeInitialState: true },
    );
    batches.length = 0;
    try {
      await data.pull();
      expect(batches).toEqual([
        ['delete:p2', 'delete:p3'],
        ['update:p1', 'update:p4'],
      ]);
    } finally {
      subscription.unsubscribe();
    }
  });

  it('받아 둔 업무를 다른 기기가 범위 밖으로 옮기면 그 변경을 반영한다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.change({ date: '2026-10-01' });
    await data.pull();
    expect(data.tasks.get(task.id)?.date).toBe('2026-10-01');
  });

  it('삭제 표식 후 늦은 스냅샷이 업무를 부활시키지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.change({}, true);
    await data.pull();
    remote.transport.snapshot = async () => ({ tasks: [task], projects: [project], cursor: 1 });
    await data.preload({ kind: 'task', id: task.id });
    expect(data.tasks.has(task.id)).toBe(false);
  });

  it('내가 지운 업무를 삭제 전에 읽은 스냅샷이 부활시키지 않는다', async () => {
    const remote = server();
    const late = deferred<TaskSnapshotResponse>();
    const data = make(remote.transport);
    await data.preload(week);
    vi.mocked(remote.transport.snapshot).mockClear().mockReturnValueOnce(late.promise);
    const loading = data.preload({ kind: 'project', projectId: project.id });
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(1));
    await data.commands.deleteTask({ taskId: task.id });
    late.resolve({ tasks: [task], projects: [project], cursor: 1 });
    await loading;
    expect(data.tasks.has(task.id)).toBe(false);
  });

  it('프로젝트 원본이 끝난 뒤 늦게 온 스냅샷은 다시 연 원본에 들어가지 않는다', async () => {
    const remote = server();
    const late = deferred<TaskSnapshotResponse>();
    vi.mocked(remote.transport.snapshot)
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ tasks: [], projects: [], cursor: 2 });
    const data = make(remote.transport);
    void data.projects.preload().catch(() => {});
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(1));
    await data.projects.cleanup();
    const reopened = data.projects.preload();
    late.resolve({ tasks: [], projects: [project], cursor: 1 });
    await reopened;
    expect(remote.transport.snapshot).toHaveBeenCalledTimes(2);
    expect(data.projects.has(project.id)).toBe(false);
    expect(data.dehydrate().cursor).toBe(2);
  });

  it('업무 원본이 끝난 뒤 늦게 온 범위 스냅샷은 다시 연 원본에 들어가지 않는다', async () => {
    const remote = server();
    const late = deferred<TaskSnapshotResponse>();
    const data = make(remote.transport);
    await data.preload({ kind: 'projects' });
    vi.mocked(remote.transport.snapshot)
      .mockClear()
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 2 });
    void data.preload(week).catch(() => {});
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(1));
    await data.taskView(week).cleanup();
    await data.tasks.cleanup();
    const reopened = data.preload(week);
    late.resolve({ tasks: [task], projects: [project], cursor: 1 });
    await reopened;
    expect(remote.transport.snapshot).toHaveBeenCalledTimes(2);
    expect(data.tasks.has(task.id)).toBe(false);
  });
});

describe('동기화가 실패하면 다시 시도한다', () => {
  it('첫 로드 이후 동기화 실패를 알리고 재시도가 성공하면 지운다', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const remote = server();
    const failure = new Error('network');
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(failure);
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(1499);
    expect(data.syncError.get()).toBe(failure);
    expect(remote.transport.changes).toHaveBeenCalledTimes(1);
    expect(data.tasks.get(task.id)?.title).toBe('회의');
    remote.change({ title: '복구 후 제목' });
    await vi.advanceTimersByTimeAsync(1);
    expect(remote.transport.changes).toHaveBeenCalledTimes(2);
    expect(data.syncError.get()).toBeNull();
    expect(data.tasks.get(task.id)?.title).toBe('복구 후 제목');
  });

  it('동기화 실패가 이어지면 재시도 간격을 무작위로 흩뿌리며 상한까지 두 배씩 늘린다', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.25).mockReturnValueOnce(0.75).mockReturnValue(0.5);
    const remote = server();
    const startedAt = Date.now();
    const pulledAt: number[] = [];
    vi.mocked(remote.transport.changes).mockImplementation(async () => {
      pulledAt.push(Date.now() - startedAt);
      throw new Error('network');
    });
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(69_000);
    expect(pulledAt).toEqual([0, 1500, 3000, 12_000, 24_000, 39_000, 54_000, 69_000]);
  });

  it('동기화가 성공하면 다음 실패의 재시도 간격을 처음으로 되돌린다', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const remote = server();
    const outcomes = ['fail', 'fail', 'ok', 'fail', 'fail'];
    const startedAt = Date.now();
    const pulledAt: number[] = [];
    vi.mocked(remote.transport.changes).mockImplementation(async ({ cursor: since }) => {
      pulledAt.push(Date.now() - startedAt);
      if (outcomes.shift() === 'fail') throw new Error('network');
      return { tasks: [], projects: [], cursor: since, hasMore: false };
    });
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(data.syncError.get()).toBeNull();
    vi.mocked(remote.transport.subscribe).mock.calls[0]?.[0]();
    await vi.advanceTimersByTimeAsync(1500);
    expect(pulledAt).toEqual([0, 1500, 4500, 10_000, 11_500]);
  });

  it('SSE 신호로 동기화가 성공하면 남아 있던 재시도를 취소하고 다음 실패를 처음 간격으로 재시도한다', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const remote = server();
    const outcomes = ['fail', 'ok', 'fail', 'fail'];
    const startedAt = Date.now();
    const pulledAt: number[] = [];
    vi.mocked(remote.transport.changes).mockImplementation(async ({ cursor: since }) => {
      pulledAt.push(Date.now() - startedAt);
      if (outcomes.shift() === 'fail') throw new Error('network');
      return { tasks: [], projects: [], cursor: since, hasMore: false };
    });
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    const signal = vi.mocked(remote.transport.subscribe).mock.calls[0]?.[0];
    await vi.advanceTimersByTimeAsync(500);
    signal?.();
    await vi.advanceTimersByTimeAsync(500);
    signal?.();
    await vi.advanceTimersByTimeAsync(1500);
    expect(pulledAt).toEqual([0, 500, 1000, 2500]);
  });

  it('원본이 모두 정리된 뒤 다시 붙으면 첫 재시도를 처음 간격으로 기다린다', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const remote = server();
    const startedAt = Date.now();
    const pulledAt: number[] = [];
    vi.mocked(remote.transport.changes).mockImplementation(async () => {
      pulledAt.push(Date.now() - startedAt);
      throw new Error('network');
    });
    const data = make(remote.transport, { realtime: true, gcTime: 2000 });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(5000);
    expect(remote.close).toHaveBeenCalledTimes(1);
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(1500);
    expect(pulledAt).toEqual([0, 1500, 5000, 6500]);
  });
});

describe('앱을 열 때 변경은 연결의 첫 신호로 한 번만 당긴다 (T409)', () => {
  const quiet = (remote: ReturnType<typeof server>) =>
    vi.mocked(remote.transport.subscribe).mockImplementation(() => remote.close);

  it.each([
    { how: '첫 범위를 받아', initial: undefined },
    { how: '서버가 그려 보낸 데이터로', initial: seed },
  ])('$how 열면 연결의 첫 신호로 변경을 한 번 당긴다', async ({ initial }) => {
    vi.useFakeTimers();
    const remote = server();
    const data = make(remote.transport, { realtime: true, initial });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(remote.transport.subscribe).toHaveBeenCalledTimes(1);
    expect(remote.transport.changes).toHaveBeenCalledTimes(1);
  });

  it('첫 신호가 오지 않으면 당기지 않고, 늦게 오면 그때 한 번 당긴다', async () => {
    vi.useFakeTimers();
    const remote = server();
    quiet(remote);
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(remote.transport.changes).not.toHaveBeenCalled();

    remote.change({ title: '연결 전의 변경' });
    vi.mocked(remote.transport.subscribe).mock.calls[0]?.[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(remote.transport.changes).toHaveBeenCalledTimes(1);
    expect(data.tasks.get(task.id)?.title).toBe('연결 전의 변경');
  });

  it('원본을 모두 놓았다가 다시 잡으면 새 연결의 첫 신호로 한 번 더 당긴다', async () => {
    vi.useFakeTimers();
    const remote = server();
    const data = make(remote.transport, { realtime: true, gcTime: 2000 });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(5000);
    expect(remote.close).toHaveBeenCalledTimes(1);
    expect(remote.transport.changes).toHaveBeenCalledTimes(1);

    await data.preload(week);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(remote.transport.subscribe).toHaveBeenCalledTimes(2);
    expect(remote.transport.changes).toHaveBeenCalledTimes(2);
  });

  it('더 이른 스냅샷이 커서를 되돌리면 신호 없이도 그 자리부터 당기고, 실패하면 다시 당긴다', async () => {
    vi.useFakeTimers();
    const remote = server(5);
    quiet(remote);
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    vi.mocked(remote.transport.snapshot).mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 3 });
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new Error('503'));
    await data.preload({ kind: 'project', projectId: 'p1' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(vi.mocked(remote.transport.changes).mock.calls.map(([request]) => request)).toEqual([
      { cursor: 3, limit: SYNC_CHANGES_LIMIT_MAX },
      { cursor: 3, limit: SYNC_CHANGES_LIMIT_MAX },
    ]);
    expect(data.dehydrate().cursor).toBe(5);
  });
});

describe('만료한 범위의 업무는 원본에서 뺀다', () => {
  it('프로젝트를 보는 동안 만료한 주간 전용 데이터만 해제한다', async () => {
    vi.useFakeTimers();
    const remote = server();
    remote.rows.set('t2', { ...task, id: 't2', projectId: null, syncSeq: 1, deleted: false });
    const data = make(remote.transport, { gcTime: 100 });
    await data.preload(week);
    const board = createLiveQueryCollection({ query: taskQuery(data, { kind: 'project', projectId: 'p1' }), startSync: true });
    try {
      await board.preload();
      await vi.advanceTimersByTimeAsync(250);
      expect(data.tasks.has('t1')).toBe(true);
      expect(data.tasks.has('t2')).toBe(false);
      await data.preload(week);
      expect(data.tasks.has('t2')).toBe(true);
    } finally {
      await board.cleanup();
    }
  });

  it('액션이 도는 동안 만료한 범위의 업무는 액션이 끝난 뒤에 해제한다', async () => {
    vi.useFakeTimers();
    const remote = server();
    remote.rows.set('t2', { ...task, id: 't2', projectId: null, syncSeq: 1, deleted: false });
    const response = deferred<{ task: Task }>();
    remote.transport.create = () => response.promise;
    const data = make(remote.transport, { gcTime: 100 });
    await data.preload(week);
    const board = createLiveQueryCollection({ query: taskQuery(data, { kind: 'project', projectId: 'p1' }), startSync: true });
    try {
      await board.preload();
      const created: Task = { ...task, id: 't3' };
      const creating = data.commands.createTask(created);
      await vi.advanceTimersByTimeAsync(250);
      expect(data.tasks.has('t2')).toBe(true);
      response.resolve({ task: created });
      await creating;
      expect(data.tasks.has('t2')).toBe(false);
      expect(data.tasks.has('t3')).toBe(true);
    } finally {
      await board.cleanup();
    }
  });
});

describe('원본에는 서버가 지금 준 업무만 남는다 (T305)', () => {
  const board = { kind: 'project', projectId: 'p1' } as const satisfies TaskScope;
  const outside: Task = { ...task, id: 't2', date: '2026-08-01' };
  const asChange = (row: Task, syncSeq: number): TaskChange => ({ ...row, syncSeq, deleted: false });
  const idsOn = (data: TaskServerCache, scope: typeof board | typeof week) =>
    [...data.taskView(scope).values()].map(({ id }) => id).sort();

  async function boardFailedButHeard(remote: ReturnType<typeof server>) {
    const data = make(remote.transport);
    await data.preload(week);
    vi.mocked(remote.transport.snapshot).mockRejectedValueOnce(new Error('503'));
    await expect(data.preload(board)).rejects.toThrow('503');
    remote.rows.set(outside.id, asChange(outside, 2));
    await data.pull();
    expect(data.tasks.has(outside.id)).toBe(true);
    return data;
  }

  it('못 받은 범위의 업무가 지워진 것을 델타로 알 수 없게 돼도, 그 범위를 받으면 뺀다', async () => {
    const remote = server();
    const data = await boardFailedButHeard(remote);
    remote.rows.delete(outside.id);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    await data.pull();
    await data.preload(board);
    expect(idsOn(data, board)).toEqual([task.id]);
  });

  it('범위를 받는 사이에 저장하거나 만든 업무는 앞서 만든 답에 없어도 남긴다', async () => {
    const remote = server();
    const data = await boardFailedButHeard(remote);
    const late = deferred<TaskSnapshotResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
    const opening = data.preload(board);
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(3));
    await data.commands.renameTask({ taskId: outside.id, title: '새 이름' });
    const created = await data.commands.createTask({ ...outside, id: 'new' });
    late.resolve({ tasks: [], projects: [project], cursor: 1 });
    await opening;
    expect(idsOn(data, board)).toEqual([created.id, task.id, outside.id].sort());
  });

  it('새로 받은 범위에 없는 업무도 이미 받아 둔 범위의 것이면 델타가 올 때까지 남긴다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.change({ projectId: 'p2', title: '옮긴 회의' });
    await data.preload(board);
    expect(idsOn(data, week)).toEqual([task.id]);
    await data.pull();
    expect(data.taskView(week).get(task.id)?.title).toBe('옮긴 회의');
    expect(idsOn(data, board)).toEqual([]);
  });

  it('다시 맞출 때 어느 한 범위에라도 있는 업무는 잠깐도 사라지지 않는다', async () => {
    const remote = server();
    remote.rows.set(outside.id, asChange(outside, 1));
    const data = make(remote.transport);
    await data.preload(board);
    await data.preload(week);
    const removed: string[] = [];
    const watch = (scope: typeof board | typeof week) =>
      data.taskView(scope).subscribeChanges(
        (changes) => {
          for (const { type, value } of changes) if (type === 'delete') removed.push(`${scope.kind} ${value.id}`);
        },
        { includeInitialState: true },
      );
    const watching = [watch(board), watch(week)];
    remote.change({ projectId: 'p2', title: '옮긴 회의' });
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    await data.pull();
    expect(data.taskView(week).get(task.id)?.title).toBe('옮긴 회의');
    expect(idsOn(data, board)).toEqual([outside.id]);
    expect(removed).toEqual([`project ${task.id}`]);
    for (const subscription of watching) subscription.unsubscribe();
  });

  it('이미 받아 둔 범위의 것이라 남긴 업무가 지워진 것이면, 그 삭제를 델타로 알 수 없게 돼도 다시 맞출 때 뺀다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.rows.delete(task.id);
    await data.preload(board);
    expect(idsOn(data, week)).toEqual([task.id]);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    await data.pull();
    expect(idsOn(data, week)).toEqual([]);
    expect(idsOn(data, board)).toEqual([]);
  });

  it('범위를 받을 때 그 범위 밖의 업무는 남기고, 답에 없는 프로젝트는 뺀다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    vi.mocked(remote.transport.snapshot).mockResolvedValueOnce({ tasks: [], projects: [], cursor: 1 });
    await data.preload({ kind: 'project', projectId: 'p2' });
    expect(idsOn(data, week)).toEqual([task.id]);
    expect([...data.projects.keys()]).toEqual([]);
  });

  it('화면이 넘긴 업무가 이미 지워졌으면 저장이 실패한 뒤 어느 화면에도 남지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    remote.rows.delete(task.id);
    await data.preload(week);
    const answer = deferred<{ task: Task }>();
    vi.mocked(remote.transport.update).mockReturnValueOnce(answer.promise);
    const saving = data.commands.setTaskStatus({ taskId: task.id, status: 'done', task });
    await vi.waitFor(() => expect(data.taskView(week).get(task.id)?.status).toBe('done'));
    answer.reject(new Error('TASK_NOT_FOUND'));
    await expect(saving).rejects.toThrow('TASK_NOT_FOUND');
    expect(idsOn(data, week)).toEqual([]);
    expect(data.tasks.has(task.id)).toBe(false);
  });

  it('화면이 넘긴 업무가 원본의 업무보다 옛것이면 원본의 값에 저장을 얹는다', async () => {
    const remote = server();
    remote.change({ title: '새 이름' });
    const data = make(remote.transport);
    await data.preload(week);
    const answer = deferred<{ task: Task }>();
    vi.mocked(remote.transport.update).mockReturnValueOnce(answer.promise);
    const saving = data.commands.setTaskStatus({ taskId: task.id, status: 'done', task });
    await vi.waitFor(() => expect(data.taskView(week).get(task.id)).toMatchObject({ status: 'done', title: '새 이름' }));
    answer.resolve({ task: { ...task, title: '새 이름', status: 'done', version: 3 } });
    await saving;
    expect(data.taskView(week).get(task.id)).toMatchObject({ status: 'done', title: '새 이름', version: 3 });
  });

  describe('도는 액션의 업무를 다른 기기가 범위 밖으로 옮기면', () => {
    const moved = asChange({ ...outside, date: '2026-10-01', version: 3 }, 3);
    type Act = (data: TaskServerCache, remote: ReturnType<typeof server>, answer: Promise<{ task: Task }>) => Promise<unknown>;
    const acts: { name: string; act: Act }[] = [
      {
        name: '화면이 넘긴 업무의 저장',
        act: (data, remote, answer) => {
          vi.mocked(remote.transport.update).mockReturnValueOnce(answer);
          return data.commands.moveTaskToDate({ taskId: outside.id, date: task.date, task: outside });
        },
      },
      {
        name: '만들기',
        act: (data, remote, answer) => {
          vi.mocked(remote.transport.create).mockReturnValueOnce(answer);
          return data.commands.createTask({ ...outside, date: task.date });
        },
      },
    ];

    async function movedWhileActing(act: Act) {
      vi.useFakeTimers();
      const remote = server();
      const data = make(remote.transport);
      await data.preload(week);
      const answer = deferred<{ task: Task }>();
      const acting = act(data, remote, answer.promise);
      await vi.advanceTimersByTimeAsync(0);
      remote.rows.set(moved.id, moved);
      remote.rows.set('unrelated', { ...moved, id: 'unrelated' });
      const pulling = data.pull();
      await vi.advanceTimersByTimeAsync(0);
      return { data, answer, acting, pulling };
    }

    it.each(acts)('$name: 늦게 온 답이 옛 날짜로 되돌리지 않고, 끝나면 원본에 남지 않는다', async ({ act }) => {
      const { data, answer, acting, pulling } = await movedWhileActing(act);
      answer.resolve({ task: { ...outside, date: task.date, version: 2 } });
      await Promise.all([acting, pulling]);
      expect(idsOn(data, week)).toEqual([task.id]);
      await vi.advanceTimersByTimeAsync(0);
      expect(data.tasks.has(outside.id)).toBe(false);
    });

    it.each(acts)('$name: 실패해도 원본에 남지 않는다', async ({ act }) => {
      const { data, answer, acting, pulling } = await movedWhileActing(act);
      answer.reject(new Error('503'));
      await expect(acting).rejects.toThrow('503');
      await pulling;
      await vi.advanceTimersByTimeAsync(0);
      expect(data.tasks.has(outside.id)).toBe(false);
    });

    it('그사이 다른 범위를 받아도 옮긴 것을 기억하고, 도는 액션의 것이 아닌 범위 밖 업무는 받지 않는다', async () => {
      const create = acts[1];
      if (!create) throw new Error('missing fixture');
      const { data, answer, acting, pulling } = await movedWhileActing(create.act);
      await pulling;
      expect([...data.tasks.keys()].sort()).toEqual([task.id, outside.id]);
      await data.preload({ kind: 'project', projectId: 'p2' });
      answer.resolve({ task: { ...outside, date: task.date, version: 2 } });
      await acting;
      expect(idsOn(data, week)).toEqual([task.id]);
    });

    it('프로젝트를 못 읽어 보내지도 못한 저장이어도 원본에 남지 않는다', async () => {
      const remote = server();
      const data = make(remote.transport);
      const projectsFail = vi.mocked(remote.transport.snapshot).getMockImplementation();
      vi.mocked(remote.transport.snapshot).mockImplementation(async (scope, signal) => {
        if (scope.kind === 'projects' || !projectsFail) throw new Error('503');
        return projectsFail(scope, signal);
      });
      await expect(Promise.all([data.preload({ kind: 'projects' }), data.preload(week)])).rejects.toThrow('503');
      expect(idsOn(data, week)).toEqual([task.id]);
      remote.rows.set(moved.id, moved);
      const page = deferred<SyncChangesResponse>();
      vi.mocked(remote.transport.changes).mockReturnValueOnce(page.promise);
      const pulling = data.pull();
      const saving = data.commands.moveTaskToDate({ taskId: outside.id, date: task.date, task: outside });
      page.resolve({ tasks: [moved], projects: [], cursor: 3, hasMore: false });
      await expect(saving).rejects.toThrow('503');
      await pulling;
      expect(remote.transport.update).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(data.tasks.has(outside.id)).toBe(false));
    });
  });

  describe('저장의 답을 기다리는 사이 커서가 만료돼 다시 맞추면', () => {
    const saved: Task = { ...outside, date: task.date, version: 2 };

    async function resyncWhileSaving(remote: ReturnType<typeof server>, data: TaskServerCache) {
      const answer = deferred<{ task: Task }>();
      vi.mocked(remote.transport.update).mockReturnValueOnce(answer.promise);
      const saving = data.commands.moveTaskToDate({ taskId: outside.id, date: task.date, task: outside });
      await vi.advanceTimersByTimeAsync(0);
      const resyncing = expire(remote, data);
      await vi.advanceTimersByTimeAsync(0);
      return { answer, saving, resyncing };
    }
    function expire(remote: ReturnType<typeof server>, data: TaskServerCache) {
      vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
      return data.pull();
    }
    async function opened() {
      vi.useFakeTimers();
      const remote = server();
      const data = make(remote.transport);
      await data.preload(week);
      return { remote, data };
    }

    it('그사이 지워진 업무를 늦게 온 답이 되살리지 않는다', async () => {
      const { remote, data } = await opened();
      const { answer, saving, resyncing } = await resyncWhileSaving(remote, data);
      await resyncing;
      answer.resolve({ task: saved });
      await saving;
      await data.pull();
      expect(idsOn(data, week)).toEqual([task.id]);
    });

    it('저장이 도는 동안에도 다시 맞춘 것이 바로 보인다 (T313)', async () => {
      const { remote, data } = await opened();
      remote.rows.delete(task.id);
      const { answer, saving, resyncing } = await resyncWhileSaving(remote, data);
      await resyncing;
      expect(idsOn(data, week)).toEqual([outside.id]);
      answer.resolve({ task: saved });
      await saving;
      await data.pull();
      expect(idsOn(data, week)).toEqual([]);
    });

    it('다시 맞추는 도중에 온 답도 되살리지 않는다', async () => {
      const { remote, data } = await opened();
      const labels = deferred<TaskSnapshotResponse>();
      vi.mocked(remote.transport.snapshot).mockReturnValueOnce(labels.promise);
      const { answer, saving, resyncing } = await resyncWhileSaving(remote, data);
      answer.resolve({ task: saved });
      await saving;
      labels.resolve({ tasks: [], projects: [project], cursor: 1 });
      await resyncing;
      expect(idsOn(data, week)).toEqual([task.id]);
    });

    it('그사이 다른 기기가 옮긴 업무는 옮긴 값으로 맞춘다', async () => {
      const { remote, data } = await opened();
      const { answer, saving, resyncing } = await resyncWhileSaving(remote, data);
      await resyncing;
      remote.rows.set(outside.id, asChange({ ...saved, title: '다른 기기의 제목', version: 3 }, 1));
      answer.resolve({ task: saved });
      await saving;
      await data.pull();
      expect(data.taskView(week).get(outside.id)).toMatchObject({ title: '다른 기기의 제목', version: 3 });
    });

    it('같은 업무의 답이 다시 읽는 사이 또 오면 그 답도 맞춘다', async () => {
      const { remote, data } = await opened();
      const second = deferred<{ task: Task }>();
      const answer = deferred<{ task: Task }>();
      vi.mocked(remote.transport.update).mockReturnValueOnce(answer.promise).mockReturnValueOnce(second.promise);
      const saving = data.commands.moveTaskToDate({ taskId: outside.id, date: task.date, task: outside });
      const savingAgain = data.commands.setTaskStatus({ taskId: outside.id, status: 'done', task: outside });
      await vi.advanceTimersByTimeAsync(0);
      await expire(remote, data);
      const late = deferred<TaskSnapshotResponse>();
      vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
      answer.resolve({ task: saved });
      await saving;
      await vi.advanceTimersByTimeAsync(0);
      second.resolve({ task: { ...saved, status: 'done', version: 3 } });
      await savingAgain;
      late.resolve({ tasks: [], projects: [project], cursor: 1 });
      await data.pull();
      expect(idsOn(data, week)).toEqual([task.id]);
    });

    it('늦게 온 만들기의 답도 다시 읽어 맞춘다', async () => {
      const { remote, data } = await opened();
      const answer = deferred<{ task: Task }>();
      vi.mocked(remote.transport.create).mockReturnValueOnce(answer.promise);
      const { id, projectId, title, date, startAt, durationMin } = { ...task, id: 'late' };
      const creating = data.commands.createTask({ id, projectId, title, date, startAt, durationMin });
      await vi.advanceTimersByTimeAsync(0);
      await expire(remote, data);
      answer.resolve({ task: { ...task, id } });
      await creating;
      await data.pull();
      expect(idsOn(data, week)).toEqual([task.id]);
    });

    it('늦게 온 답이 둘이면 둘 다 다시 읽어 맞춘다', async () => {
      const { remote, data } = await opened();
      const [first, second] = [deferred<{ task: Task }>(), deferred<{ task: Task }>()];
      vi.mocked(remote.transport.update).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      const saving = [
        data.commands.setTaskStatus({ taskId: task.id, status: 'done' }),
        data.commands.moveTaskToDate({ taskId: outside.id, date: task.date, task: outside }),
      ];
      await vi.advanceTimersByTimeAsync(0);
      remote.rows.delete(task.id);
      const resyncing = expire(remote, data);
      await vi.advanceTimersByTimeAsync(0);
      first.resolve({ task: { ...task, status: 'done', version: 2 } });
      second.resolve({ task: saved });
      await Promise.all([...saving, resyncing]);
      await data.pull();
      expect(idsOn(data, week)).toEqual([]);
    });

    it('다시 읽은 업무가 받아 둔 범위 밖이면 원본에 남기지 않는다 (T306)', async () => {
      const { remote, data } = await opened();
      const moved: Task = { ...task, date: outside.date, version: 2 };
      const answer = deferred<{ task: Task }>();
      vi.mocked(remote.transport.update).mockReturnValueOnce(answer.promise);
      const saving = data.commands.moveTaskToDate({ taskId: task.id, date: moved.date });
      await vi.advanceTimersByTimeAsync(0);
      remote.rows.set(task.id, asChange(moved, 1));
      const resyncing = expire(remote, data);
      await vi.advanceTimersByTimeAsync(0);
      answer.resolve({ task: moved });
      await Promise.all([saving, resyncing]);
      await data.pull();
      expect(remote.transport.snapshot).toHaveBeenLastCalledWith({ kind: 'task', id: task.id }, expect.any(AbortSignal));
      expect(data.tasks.has(task.id)).toBe(false);
    });

    it('델타를 끝까지 받은 뒤에 다시 읽어, 다시 읽지 못해도 남은 쪽의 변경까지 보인다 (T306)', async () => {
      const { remote, data } = await opened();
      const { answer, saving, resyncing } = await resyncWhileSaving(remote, data);
      await resyncing;
      remote.change({ title: '다른 기기의 제목' });
      vi.mocked(remote.transport.changes).mockResolvedValueOnce({ tasks: [], projects: [], cursor: 1, hasMore: true });
      vi.mocked(remote.transport.snapshot).mockRejectedValueOnce(new Error('503'));
      answer.resolve({ task: saved });
      await saving;
      await vi.advanceTimersByTimeAsync(0);
      expect(data.tasks.get(task.id)?.title).toBe('다른 기기의 제목');
      await vi.advanceTimersByTimeAsync(1499);
      expect(data.syncError.get()).toBeInstanceOf(Error);
      await vi.advanceTimersByTimeAsync(1);
      expect(idsOn(data, week)).toEqual([task.id]);
    });

    it('다시 읽지 못하는 동안에도 저장한 값과 새 델타를 보이고, 읽을 수 있게 되면 스스로 맞춘다', async () => {
      const { remote, data } = await opened();
      const { answer, saving, resyncing } = await resyncWhileSaving(remote, data);
      await resyncing;
      remote.change({ title: '다른 기기의 제목' });
      vi.mocked(remote.transport.snapshot).mockRejectedValueOnce(new Error('503'));
      answer.resolve({ task: saved });
      await saving;
      await vi.advanceTimersByTimeAsync(0);
      expect(data.taskView(week).get(outside.id)).toMatchObject({ date: task.date, version: 2 });
      expect(data.tasks.get(task.id)?.title).toBe('다른 기기의 제목');
      await vi.advanceTimersByTimeAsync(1499);
      expect(data.syncError.get()).toBeInstanceOf(Error);
      await vi.advanceTimersByTimeAsync(1);
      expect(idsOn(data, week)).toEqual([task.id]);
      expect(data.syncError.get()).toBeNull();
      const asked = vi.mocked(remote.transport.snapshot).mock.calls.length;
      await data.pull();
      expect(remote.transport.snapshot).toHaveBeenCalledTimes(asked);
    });
  });

  it('다시 맞춘 뒤에 시작한 저장은 답만 넣고 다시 읽지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    await data.pull();
    vi.mocked(remote.transport.snapshot).mockClear();
    await data.commands.renameTask({ taskId: task.id, title: '새 이름' });
    await data.pull();
    expect(remote.transport.snapshot).not.toHaveBeenCalled();
  });
});
