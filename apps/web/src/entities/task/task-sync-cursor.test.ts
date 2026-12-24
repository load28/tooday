import { createLiveQueryCollection } from '@tanstack/react-db';
import { QueryObserver } from '@tanstack/react-query';
import {
  SYNC_CHANGES_LIMIT_MAX,
  type SyncChangesResponse,
  type Task,
  type TaskChange,
  type TaskRangeResponse,
  type TaskScope,
} from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { taskQuery } from '@/entities/task/queries';
import { matchesScope } from '@/entities/task/scope';
import type { TaskServerCache } from '@/entities/task/server-cache';
import { closeSources, deferred, make, project, seed, server, task, week } from '@/entities/task/server-cache.fixture';

describe('델타는 커서부터, 원본이 있는 동안 읽는다', () => {
  it('새 범위의 스냅샷 커서가 기존 범위의 미수신 변경을 건너뛰지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.change({ title: '원격 변경' });
    await data.preload({ kind: 'task', id: 'missing' });
    await data.pull();
    expect(data.tasks.get('t1')?.title).toBe('원격 변경');
    expect(remote.transport.changes).toHaveBeenLastCalledWith(
      { cursor: 1, limit: SYNC_CHANGES_LIMIT_MAX },
      expect.any(AbortSignal),
    );
  });

  it('첫 스냅샷이 커서를 주기 전에는 델타를 읽지 않는다', async () => {
    const remote = server();
    const first = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(first.promise);
    const data = make(remote.transport);
    const loading = data.preload(week);
    await data.pull();
    first.resolve({ tasks: [], projects: [project], cursor: 1 });
    await loading;
    expect(remote.transport.changes).not.toHaveBeenCalled();
  });

  it('원본이 모두 끝난 뒤에는 델타를 읽지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    await closeSources(data);
    await data.pull();
    expect(remote.transport.changes).not.toHaveBeenCalled();
  });
});

describe('델타는 커서부터, 원본이 있는 동안 읽는다', () => {
  it('새 범위의 스냅샷 커서가 기존 범위의 미수신 변경을 건너뛰지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.change({ title: '원격 변경' });
    await data.preload({ kind: 'task', id: 'missing' });
    await data.pull();
    expect(data.tasks.get('t1')?.title).toBe('원격 변경');
    expect(remote.transport.changes).toHaveBeenLastCalledWith(
      { cursor: 1, limit: SYNC_CHANGES_LIMIT_MAX },
      expect.any(AbortSignal),
    );
  });

  it('첫 스냅샷이 커서를 주기 전에는 델타를 읽지 않는다', async () => {
    const remote = server();
    const first = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(first.promise);
    const data = make(remote.transport);
    const loading = data.preload(week);
    await data.pull();
    first.resolve({ tasks: [], projects: [project], cursor: 1 });
    await loading;
    expect(remote.transport.changes).not.toHaveBeenCalled();
  });

  it('원본이 모두 끝난 뒤에는 델타를 읽지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    await closeSources(data);
    await data.pull();
    expect(remote.transport.changes).not.toHaveBeenCalled();
  });
});

function pageOneSeqAtATime(remote: ReturnType<typeof server>) {
  vi.mocked(remote.transport.changes).mockImplementation(async ({ cursor: since }) => {
    const rest = [...remote.rows.values()].filter((row) => row.syncSeq > since).sort((a, b) => a.syncSeq - b.syncSeq);
    const page = rest.slice(0, 1);
    return { tasks: page, projects: [], cursor: page[0]?.syncSeq ?? since, hasMore: rest.length > 1 };
  });
}

describe('델타 이어받기 (T142)', () => {
  it('서버가 더 있다고 하면 응답 커서로 이어받아 끝까지 반영하고, 요청마다 limit을 싣는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.rows.set(task.id, { ...task, title: '바뀐 제목', version: 2, syncSeq: 2, deleted: false });
    remote.rows.set('t2', { ...task, id: 't2', title: '둘째', syncSeq: 3, deleted: false });
    remote.rows.set('t3', { ...task, id: 't3', title: '셋째', syncSeq: 4, deleted: false });
    pageOneSeqAtATime(remote);

    await data.pull();

    expect(vi.mocked(remote.transport.changes).mock.calls.map(([request]) => request)).toEqual([
      { cursor: 1, limit: SYNC_CHANGES_LIMIT_MAX },
      { cursor: 2, limit: SYNC_CHANGES_LIMIT_MAX },
      { cursor: 3, limit: SYNC_CHANGES_LIMIT_MAX },
    ]);
    expect([...data.tasks.values()].map((row) => row.title).sort()).toEqual(['둘째', '바뀐 제목', '셋째']);
  });

  it('마지막 페이지를 받는 중에 온 신호로 한 번 더 당긴다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const last = deferred<SyncChangesResponse>();
    vi.mocked(remote.transport.changes)
      .mockResolvedValueOnce({ tasks: [], projects: [], cursor: 2, hasMore: true })
      .mockReturnValueOnce(last.promise)
      .mockResolvedValueOnce({ tasks: [], projects: [], cursor: 4, hasMore: false });

    const pulling = data.pull();
    await vi.waitFor(() => expect(remote.transport.changes).toHaveBeenCalledTimes(2));
    void data.pull();
    last.resolve({ tasks: [], projects: [], cursor: 3, hasMore: false });
    await pulling;

    expect(remote.transport.changes).toHaveBeenCalledTimes(3);
    expect(remote.transport.changes).toHaveBeenLastCalledWith(
      { cursor: 3, limit: SYNC_CHANGES_LIMIT_MAX },
      expect.any(AbortSignal),
    );
  });
});

describe('읽기는 서로 기다리지 않는다 (T306)', () => {
  const board = { kind: 'project', projectId: 'p1' } as const satisfies TaskScope;
  const detail = { kind: 'task', id: task.id } as const satisfies TaskScope;
  const never = () => new Promise<never>(() => {});
  const empty = (cursor: number): SyncChangesResponse => ({ tasks: [], projects: [], cursor, hasMore: false });
  const moved: TaskChange = { ...task, projectId: 'p2', date: '2026-08-01', version: 2, syncSeq: 3, deleted: false };
  const askedFrom = (transport: TaskTransport) => vi.mocked(transport.changes).mock.calls.map(([{ cursor }]) => cursor);

  it.each([
    {
      stuck: '델타',
      stop: (data: TaskServerCache, { transport }: ReturnType<typeof server>) => {
        vi.mocked(transport.changes).mockImplementationOnce(never);
        void data.pull().catch(() => {});
      },
    },
    {
      stuck: '다른 범위',
      stop: (data: TaskServerCache, { transport }: ReturnType<typeof server>) => {
        vi.mocked(transport.snapshot).mockImplementationOnce(never);
        void data.preload(board).catch(() => {});
      },
    },
  ])('답이 오지 않아도 다른 화면이 열린다: $stuck', async ({ stop }) => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    stop(data, remote);
    await data.preload(detail);
    expect(data.taskView(detail).get(task.id)?.title).toBe(task.title);
  });

  it('델타가 지나간 뒤에 온 더 이른 스냅샷은 그 자리부터 다시 당겨, 범위를 떠난 업무를 남기지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport, { realtime: true });
    await data.preload({ kind: 'projects' });
    await vi.waitFor(() => expect(askedFrom(remote.transport)).toEqual([1]));
    const late = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
    const opening = data.preload(board);
    remote.rows.set(task.id, moved);
    vi.mocked(remote.transport.changes).mockImplementation(async ({ cursor }) => ({
      ...empty(3),
      tasks: cursor < 3 ? [moved] : [],
    }));
    await data.pull();
    expect(data.tasks.has(task.id)).toBe(false);

    late.resolve({ tasks: [task], projects: [project], cursor: 1 });
    await opening;
    await vi.waitFor(() => expect(data.taskView(board).size).toBe(0));
    await vi.waitFor(() => expect(data.dehydrate().cursor).toBe(3));
    expect(askedFrom(remote.transport)).toEqual([1, 1, 1]);
  });

  it('물러난 자리부터 다시 당기기가 실패하면 다시 시도한다', async () => {
    vi.useFakeTimers();
    const remote = server(5);
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(remote.transport.snapshot).mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 3 });
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new Error('503'));
    await data.preload(board);
    await vi.advanceTimersByTimeAsync(3000);
    expect(askedFrom(remote.transport)).toEqual([5, 3, 3]);
    expect(data.dehydrate().cursor).toBe(5);
  });

  it('델타를 받는 중에 들어온 스냅샷보다 커서가 앞서지 않고, 그 자리부터 이어 당긴다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const first = deferred<SyncChangesResponse>();
    vi.mocked(remote.transport.changes).mockReturnValueOnce(first.promise).mockResolvedValue(empty(5));
    const pulling = data.pull();
    vi.mocked(remote.transport.snapshot).mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 2 });
    await data.preload(board);
    first.resolve(empty(5));
    await pulling;
    expect(askedFrom(remote.transport)).toEqual([1, 2]);
    expect(data.dehydrate().cursor).toBe(5);
  });

  it('다시 맞추는 중에 들어온 스냅샷보다도 커서가 앞서지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const projects = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError()).mockResolvedValue(empty(9));
    vi.mocked(remote.transport.snapshot)
      .mockReturnValueOnce(projects.promise)
      .mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 6 })
      .mockResolvedValueOnce({ tasks: [task], projects: [project], cursor: 9 })
      .mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 9 });
    const pulling = data.pull();
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(2));
    await data.preload(board);
    projects.resolve({ tasks: [], projects: [project], cursor: 9 });
    await pulling;
    expect(askedFrom(remote.transport)).toEqual([1, 6]);
  });

  it('다시 맞춘 스냅샷들의 자리가 다르면 가장 이른 자리부터 이어 당긴다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError()).mockResolvedValue(empty(9));
    vi.mocked(remote.transport.snapshot)
      .mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 6 })
      .mockResolvedValueOnce({ tasks: [task], projects: [project], cursor: 9 });
    await data.pull();
    expect(askedFrom(remote.transport)).toEqual([1, 6]);
  });

  it('다시 맞추는 사이에 새로 받은 범위도 다시 물어, 두 범위에 걸친 지워진 업무를 남기지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.rows.delete(task.id);
    const answer: TaskRangeResponse = { tasks: [], projects: [project], cursor: 9 };
    const late = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError()).mockResolvedValue(empty(9));
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise).mockResolvedValue(answer);
    const pulling = data.pull();
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(2));
    await data.preload(board);
    late.resolve(answer);
    await pulling;
    expect(data.taskView(week).size).toBe(0);
    expect(data.taskView(board).size).toBe(0);
  });

  it('받는 사이에 다시 맞춘 범위는 한 번 더 물어, 그 범위로 옮긴 뒤 지워진 업무를 남기지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const late = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
    const opening = data.preload(board);
    await data.commands.moveTaskToDate({ taskId: task.id, date: '2026-08-01' });
    remote.rows.delete(task.id);
    const answer: TaskRangeResponse = { tasks: [], projects: [project], cursor: 9 };
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError()).mockResolvedValue(empty(9));
    vi.mocked(remote.transport.snapshot).mockResolvedValue(answer);
    await data.pull();
    late.resolve(answer);
    await opening;
    expect(data.taskView(board).size).toBe(0);
  });

  it('받는 중이던 범위의 답이 오지 않아도, 커서가 만료되면 열린 화면은 다시 맞춘다', async () => {
    const remote = server();
    const { snapshot } = remote.transport;
    const data = make(remote.transport);
    await data.preload(week);
    remote.transport.snapshot = vi.fn((scope, signal) => (scope.kind === 'project' ? never() : snapshot(scope, signal)));
    void data.preload(board).catch(() => {});
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledWith(board, expect.any(AbortSignal)));
    remote.change({ title: '새 이름' });
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    await data.pull();
    expect(data.taskView(week).get(task.id)?.title).toBe('새 이름');
  });

  it('묻는 사이에 다른 범위로도 받은 업무는, 답에 없어도 델타가 올 때까지 그 범위에 남긴다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload({ kind: 'projects' });
    vi.mocked(remote.transport.snapshot).mockRejectedValueOnce(new Error('503'));
    await expect(data.preload(board)).rejects.toThrow('503');
    remote.change({ title: '새 이름' });
    await data.pull();
    const late = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
    const opening = data.preload(board);
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(3));
    await data.preload(week);
    remote.change({ projectId: 'p2' });
    late.resolve({ tasks: [], projects: [project], cursor: 3 });
    await opening;
    expect([...data.taskView(week).values()].map(({ id }) => id)).toEqual([task.id]);
    await data.pull();
    expect(data.taskView(week).get(task.id)?.projectId).toBe('p2');
    expect(data.taskView(board).size).toBe(0);
  });

  it('집계를 읽는 사이에 델타가 와도, 그 변경까지 센 값을 보여 준다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const count = (doneCount: number) => ({ projects: [{ ...project, totalCount: 1, doneCount }] });
    const beforeChange = deferred<ReturnType<typeof count>>();
    vi.mocked(remote.transport.summaries).mockReturnValueOnce(beforeChange.promise).mockResolvedValue(count(1));
    const opening = data.preloadSummaries();
    await vi.waitFor(() => expect(remote.transport.summaries).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    await data.pull();
    beforeChange.resolve(count(0));
    await opening;
    expect(data.summaryView().toArray).toMatchObject([{ doneCount: 1 }]);
  });

  it('서버 렌더는 가장 이른 커서를 싣고 델타를 당기지 않는다', async () => {
    const remote = server();
    vi.mocked(remote.transport.snapshot)
      .mockResolvedValueOnce({ tasks: [task], projects: [project], cursor: 5 })
      .mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 3 });
    const data = make(remote.transport);
    await Promise.all([data.preload(week), data.preload({ kind: 'projects' })]);
    expect(data.dehydrate().cursor).toBe(3);
    expect(remote.transport.changes).not.toHaveBeenCalled();
  });
});

describe('동기화 커서 만료 (T052 C)', () => {
  it('델타가 커서 만료로 거절되면 스냅샷으로 다시 맞추고, 서버에서 정리된 삭제를 반영한 뒤 새 커서로 이어 간다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    expect(data.tasks.has(task.id)).toBe(true);

    // 다른 기기가 t1을 지우고, 30일 뒤 서버가 tombstone을 정리했다 — 델타로는 삭제를 받을 수 없다
    remote.rows.delete(task.id);
    remote.rows.set('t2', { ...task, id: 't2', title: '새 일', syncSeq: 9, deleted: false });
    const latest = 9;
    remote.transport.snapshot = vi.fn(async (scope) => ({
      tasks: [...remote.rows.values()]
        .filter((row) => !row.deleted && matchesScope(row, scope))
        .map(({ syncSeq: _s, deleted: _d, ...row }) => row),
      projects: [],
      cursor: latest,
    }));
    vi.mocked(remote.transport.changes).mockImplementation(async ({ cursor: since }) => {
      if (since < latest) throw new SyncCursorExpiredError();
      return { tasks: [], projects: [], cursor: latest, hasMore: false };
    });

    await data.pull();
    expect(data.tasks.has(task.id)).toBe(false);
    expect(data.tasks.get('t2')?.title).toBe('새 일');
    expect(data.projects.has(project.id)).toBe(false);
    expect(remote.transport.snapshot).toHaveBeenCalledWith({ kind: 'projects' }, expect.any(AbortSignal));
    expect(remote.transport.snapshot).toHaveBeenCalledWith(week, expect.any(AbortSignal));
    expect(remote.transport.changes).toHaveBeenLastCalledWith(
      { cursor: latest, limit: SYNC_CHANGES_LIMIT_MAX },
      expect.any(AbortSignal),
    );
    expect(data.syncError.get()).toBeNull();
  });

  it('넣는 사이에 버려졌다 다시 잡힌 범위도 다시 맞춰, 서버에서 지워진 업무를 남기지 않는다 (T274)', async () => {
    vi.useFakeTimers();
    const remote = server();
    const gone: Task = { ...task, id: 't2' };
    remote.rows.set(gone.id, { ...gone, syncSeq: 1, deleted: false });
    const data = make(remote.transport, { gcTime: 100 });
    const keep = data.projects.subscribeChanges(() => {});
    await vi.advanceTimersByTimeAsync(0);
    const first = deferred<TaskRangeResponse>();
    const saved = deferred<{ task: Task }>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(first.promise);
    vi.mocked(remote.transport.update).mockReturnValueOnce(saved.promise);

    const left = createLiveQueryCollection({ query: taskQuery(data, week), startSync: true });
    void left.preload().catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    const action = data.commands.setTaskStatus({ taskId: task.id, status: 'done', task });
    await vi.advanceTimersByTimeAsync(0);
    first.resolve({ tasks: [task, gone], projects: [project], cursor: 1 });
    await vi.advanceTimersByTimeAsync(0);
    await left.cleanup();
    await vi.advanceTimersByTimeAsync(100);

    remote.rows.delete(gone.id);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    const pulling = data.pull();
    const back = createLiveQueryCollection({ query: taskQuery(data, week), startSync: true });
    const ready = back.preload();
    await vi.advanceTimersByTimeAsync(0);
    saved.resolve({ task: { ...task, status: 'done', version: 2 } });
    await Promise.all([action, pulling, ready]);
    expect(back.toArray.map(({ id }) => id)).toEqual([task.id]);
    await back.cleanup();
    keep.unsubscribe();
  });

  it('초기 데이터의 범위에 프로젝트가 있어도 다시 맞출 때 한 번만 받는다 (T274)', async () => {
    const remote = server();
    const data = make(remote.transport, { initial: seed });
    await data.preload(week);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    await data.pull();
    expect(vi.mocked(remote.transport.snapshot).mock.calls.map(([scope]) => scope)).toEqual([{ kind: 'projects' }, week]);
  });

  it('스냅샷에 없는 행이라도 받아 둔 범위 밖이면 건드리지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload({ kind: 'task', id: task.id });
    remote.transport.snapshot = vi.fn(async () => ({ tasks: [], projects: [project], cursor: 5 }));
    vi.mocked(remote.transport.changes)
      .mockRejectedValueOnce(new SyncCursorExpiredError())
      .mockResolvedValue({ tasks: [], projects: [], cursor: 5, hasMore: false });

    await data.pull();
    // 단건 범위를 다시 받았는데 없으니 지운다
    expect(data.tasks.has(task.id)).toBe(false);
    expect(data.projects.has(project.id)).toBe(true);
  });

  it('다시 맞추면서 뺀 행은 다른 범위의 스냅샷에 있으면 다시 들어온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload({ kind: 'task', id: task.id });
    vi.mocked(remote.transport.snapshot)
      .mockResolvedValueOnce({ tasks: [], projects: [], cursor: 5 })
      .mockResolvedValueOnce({ tasks: [], projects: [], cursor: 5 });
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    await data.pull();
    expect(data.tasks.has(task.id)).toBe(false);
    expect(data.projects.has(project.id)).toBe(false);

    await data.preload(week);
    expect(data.tasks.has(task.id)).toBe(true);
    expect(data.projects.has(project.id)).toBe(true);
  });

  it('다시 맞춘 뒤에는 보고 있는 프로젝트 집계와 인사이트를 다시 불러온다 (T290)', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const summaries = data.summaryView().subscribeChanges(() => {});
    const leaveInsights = new QueryObserver(
      data.insights.client,
      data.insights.options({ today: '2026-09-16', days: 28 }),
    ).subscribe(() => {});
    await vi.waitFor(() => {
      expect(remote.transport.summaries).toHaveBeenCalledTimes(1);
      expect(remote.transport.insights).toHaveBeenCalledTimes(1);
    });
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());

    await data.pull();

    await vi.waitFor(() => {
      expect(remote.transport.summaries).toHaveBeenCalledTimes(2);
      expect(remote.transport.insights).toHaveBeenCalledTimes(2);
    });
    summaries.unsubscribe();
    leaveInsights();
  });

  it('다시 맞춘 뒤에는 가장 이른 스냅샷의 커서부터 이어 받는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    vi.mocked(remote.transport.snapshot)
      .mockResolvedValueOnce({ tasks: [], projects: [project], cursor: 5 })
      .mockResolvedValueOnce({ tasks: [task], projects: [project], cursor: 7 });
    await data.pull();
    expect(remote.transport.changes).toHaveBeenLastCalledWith(
      { cursor: 5, limit: SYNC_CHANGES_LIMIT_MAX },
      expect.any(AbortSignal),
    );
  });

  it('커서 만료가 아닌 실패는 재동기화하지 않고 그대로 알린다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const failure = new Error('network');
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(failure);
    vi.mocked(remote.transport.snapshot).mockClear();
    await expect(data.pull()).rejects.toBe(failure);
    expect(remote.transport.snapshot).not.toHaveBeenCalled();
    expect(data.tasks.has(task.id)).toBe(true);
  });

  it('다시 맞추는 도중 세션이 끝나면 남은 범위를 더 요청하지 않는다 (T274)', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const late = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockClear().mockReturnValueOnce(late.promise);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    const pulling = expect(data.pull()).rejects.toThrow('인증 세션이 종료되었습니다.');
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(1));
    await data.dispose();
    late.resolve({ tasks: [], projects: [project], cursor: 5 });
    await pulling;
    expect(remote.transport.snapshot).toHaveBeenCalledTimes(1);
  });
});
