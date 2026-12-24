import { inspect } from 'node:util';
import { createLiveQueryCollection } from '@tanstack/react-db';
import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import {
  type Project,
  type ProjectSummary,
  SYNC_CHANGES_LIMIT_MAX,
  type SyncChangesResponse,
  type Task,
  type TaskChange,
  type TaskRangeResponse,
  type TaskScope,
} from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { taskQuery } from '@/entities/task/queries';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache, type TaskHydration, type TaskServerCache } from '@/entities/task/server-cache';

const task: Task = {
  id: 't1',
  projectId: 'p1',
  title: '회의',
  date: '2026-09-16',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 1,
};
const project: Project = { id: 'p1', name: '앱', color: 'blue' };
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const seed: TaskHydration = {
  userId: 'u1',
  cursor: 10,
  tasks: [task],
  projects: [project],
  scopes: [{ kind: 'projects' }, week],
};
const resources: TaskServerCache[] = [];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function server(initialCursor = 1) {
  let cursor = initialCursor;
  const rows = new Map<string, TaskChange>([[task.id, { ...task, syncSeq: cursor, deleted: false }]]);
  const close = vi.fn();
  const transport: TaskTransport = {
    snapshot: vi.fn(async (scope) => ({
      tasks: [...rows.values()]
        .filter((row) => !row.deleted && matchesScope(row, scope))
        .map(({ syncSeq: _s, deleted: _d, ...row }) => row),
      projects: [project],
      cursor,
    })),
    changes: vi.fn(async ({ cursor: since }) => ({
      tasks: [...rows.values()].filter((row) => row.syncSeq > since),
      projects: [],
      cursor,
      hasMore: false,
    })),
    update: vi.fn(async ({ id, patch }) => {
      const row = rows.get(id);
      if (!row) throw new Error('not found');
      const updated = { ...row, ...patch, version: row.version + 1, syncSeq: ++cursor };
      rows.set(id, updated);
      const { syncSeq: _s, deleted: _d, ...value } = updated;
      return { task: value };
    }),
    create: vi.fn(async (input) => ({ task: { ...task, ...input, id: 'new' } })),
    createProject: vi.fn(async (input) => ({ project: { ...input, id: 'new-project' }, syncSeq: ++cursor })),
    remove: vi.fn(async (id) => {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, deleted: true, version: row.version + 1, syncSeq: ++cursor });
      return { id };
    }),
    subscribe: vi.fn(() => close),
    summaries: vi.fn(async () => ({ projects: [] })),
    insights: vi.fn(async () => EMPTY_INSIGHTS),
  };
  return {
    transport,
    close,
    rows,
    change(patch: Partial<Task>, deleted = false) {
      const row = rows.get(task.id);
      if (!row) throw new Error('missing fixture');
      rows.set(task.id, { ...row, ...patch, deleted, version: row.version + 1, syncSeq: ++cursor });
    },
  };
}
function pageOneSeqAtATime(remote: ReturnType<typeof server>) {
  vi.mocked(remote.transport.changes).mockImplementation(async ({ cursor: since }) => {
    const rest = [...remote.rows.values()].filter((row) => row.syncSeq > since).sort((a, b) => a.syncSeq - b.syncSeq);
    const page = rest.slice(0, 1);
    return { tasks: page, projects: [], cursor: page[0]?.syncSeq ?? since, hasMore: rest.length > 1 };
  });
}
function make(transport: TaskTransport, options: Parameters<typeof createTaskServerCache>[2] = {}) {
  const data = createTaskServerCache('u1', transport, { realtime: false, ...options });
  resources.push(data);
  return data;
}
async function closeSources(data: TaskServerCache) {
  await Promise.all([data.taskView(week).cleanup(), data.projectView().cleanup()]);
  await Promise.all([data.tasks.cleanup(), data.projects.cleanup()]);
}

afterEach(async () => {
  await Promise.all(resources.splice(0).map((data) => data.dispose()));
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('공용 Task 데이터', () => {
  it('날짜·프로젝트·단건 조회가 같은 낙관적 변경과 서버 응답을 본다', async () => {
    const remote = server();
    const response = deferred<{ task: Task }>();
    remote.transport.update = vi.fn(() => response.promise);
    const data = make(remote.transport);
    await data.preload(week);
    const today = createLiveQueryCollection({ query: taskQuery(data, week), startSync: true });
    const board = createLiveQueryCollection({ query: taskQuery(data, { kind: 'project', projectId: 'p1' }), startSync: true });
    const detail = createLiveQueryCollection({ query: taskQuery(data, { kind: 'task', id: 't1' }), startSync: true });
    try {
      await Promise.all([today.preload(), board.preload(), detail.preload()]);
      const mutation = data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
      await vi.waitFor(() => expect(today.toArray[0]?.status).toBe('done'));
      expect(board.toArray[0]?.status).toBe('done');
      expect(detail.toArray[0]?.status).toBe('done');
      expect(remote.transport.update).toHaveBeenCalledWith({ id: 't1', patch: { status: 'done' } }, expect.any(AbortSignal));
      response.resolve({ task: { ...task, status: 'done', version: 2 } });
      await mutation;
      expect(data.tasks.get('t1')?.version).toBe(2);
    } finally {
      await Promise.all([today.cleanup(), board.cleanup(), detail.cleanup()]);
    }
  });

  it('실패한 낙관적 수정은 원격 변경을 덮어쓰지 않는다', async () => {
    const remote = server();
    const response = deferred<{ task: Task }>();
    remote.transport.update = () => response.promise;
    const data = make(remote.transport);
    await data.preload(week);
    const mutation = data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    const failed = expect(mutation).rejects.toThrow('저장 실패');
    await vi.waitFor(() => expect(data.tasks.get('t1')?.status).toBe('done'));
    remote.change({ title: '다른 기기의 제목' });
    const pulling = data.pull();
    response.reject(new Error('저장 실패'));
    await failed;
    await pulling;
    expect(data.tasks.get('t1')).toMatchObject({ title: '다른 기기의 제목', status: 'todo', version: 2 });
  });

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

  it('다른 날짜로 이동해도 프로젝트 조회에서 같은 업무를 유지한다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    await data.preload({ kind: 'project', projectId: 'p1' });
    remote.change({ date: '2026-10-01' });
    await data.pull();
    expect(data.tasks.get('t1')?.date).toBe('2026-10-01');
    expect([...data.tasks.values()].filter((row) => matchesScope(row, week))).toEqual([]);
    expect([...data.tasks.values()].filter((row) => matchesScope(row, { kind: 'project', projectId: 'p1' }))).toHaveLength(1);
  });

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
    const late = deferred<TaskRangeResponse>();
    const data = make(remote.transport);
    await data.preload(week);
    vi.mocked(remote.transport.snapshot).mockClear().mockReturnValueOnce(late.promise);
    const loading = data.preload({ kind: 'task', id: task.id });
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(1));
    await data.commands.deleteTask({ taskId: task.id });
    late.resolve({ tasks: [task], projects: [project], cursor: 1 });
    await loading;
    expect(data.tasks.has(task.id)).toBe(false);
  });

  it('서버 초기 데이터를 복원하면 첫 조회에 네트워크를 요구하지 않는다', async () => {
    const remote = server();
    const original = make(remote.transport);
    await original.preload(week);
    const snapshot = original.dehydrate();
    const other = server();
    const restored = make(other.transport, { initial: snapshot });
    await restored.preload(week);
    expect(restored.tasks.get(task.id)).toMatchObject(task);
    expect(other.transport.snapshot).not.toHaveBeenCalled();
  });

  it('서버 초기 데이터로 복원한 행을 더 이른 스냅샷이 되돌리지 않는다', async () => {
    const remote = server();
    const latest = { task: { ...task, title: '최신 제목', version: 3 }, project: { ...project, name: '최신 이름' } };
    const data = make(remote.transport, {
      initial: {
        userId: 'u1',
        cursor: 5,
        tasks: [latest.task],
        projects: [latest.project],
        scopes: [{ kind: 'projects' }, week],
      },
    });
    await data.preload({ kind: 'task', id: task.id });
    expect(remote.transport.snapshot).toHaveBeenCalledTimes(1);
    expect(data.tasks.get(task.id)).toMatchObject(latest.task);
    expect(data.projects.get(project.id)).toMatchObject(latest.project);
  });

  it('프로젝트 원본이 끝난 뒤 늦게 온 스냅샷은 다시 연 원본에 들어가지 않는다', async () => {
    const remote = server();
    const late = deferred<TaskRangeResponse>();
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
    const late = deferred<TaskRangeResponse>();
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

  describe('처음 읽기가 실패한 뒤 서버가 살아나면 (T300)', () => {
    const summary = { ...project, totalCount: 1, doneCount: 0 };
    const down = () => new Error('503');
    function shortOutage() {
      const remote = server();
      const working = server();
      vi.mocked(remote.transport.snapshot).mockRejectedValue(down());
      vi.mocked(remote.transport.summaries).mockRejectedValue(down());
      return {
        remote,
        data: make(remote.transport),
        restore() {
          vi.mocked(remote.transport.snapshot).mockReset().mockImplementation(working.transport.snapshot);
          vi.mocked(remote.transport.summaries)
            .mockReset()
            .mockResolvedValue({ projects: [summary] });
        },
      };
    }

    it.each<{ name: string; open: (data: TaskServerCache) => Promise<void>; ids: (data: TaskServerCache) => string[] }>([
      {
        name: '프로젝트',
        open: (data) => data.preload({ kind: 'projects' }),
        ids: (data) => data.projectView().toArray.map(({ id }) => id),
      },
      { name: '한 주', open: (data) => data.preload(week), ids: (data) => data.taskView(week).toArray.map(({ id }) => id) },
      {
        name: '업무 하나',
        open: (data) => data.preload({ kind: 'task', id: task.id }),
        ids: (data) => data.taskView({ kind: 'task', id: task.id }).toArray.map(({ id }) => id),
      },
      {
        name: '프로젝트의 업무',
        open: (data) => data.preload({ kind: 'project', projectId: project.id }),
        ids: (data) => data.taskView({ kind: 'project', projectId: project.id }).toArray.map(({ id }) => id),
      },
      {
        name: '프로젝트 집계',
        open: (data) => data.preloadSummaries(),
        ids: (data) => data.summaryView().toArray.map(({ id }) => id),
      },
    ])('다시 열 때 새로 읽는다: $name', async ({ open, ids }) => {
      const { data, restore } = shortOutage();
      await expect(open(data)).rejects.toThrow('503');
      await expect(open(data)).rejects.toThrow('503');
      restore();
      await open(data);
      expect(ids(data)).toHaveLength(1);
    });

    it('프로젝트를 못 읽어 거절된 저장도 다시 하면 된다', async () => {
      const { remote, data, restore } = shortOutage();
      const save = () => data.commands.setTaskStatus({ taskId: task.id, status: 'done', task });
      await expect(save()).rejects.toThrow('503');
      restore();
      await save();
      expect(remote.rows.get(task.id)?.status).toBe('done');
    });

    it('저장이 먼저 실패한 뒤 처음 여는 화면도 열린다', async () => {
      const { data, restore } = shortOutage();
      await expect(data.commands.setTaskStatus({ taskId: task.id, status: 'done', task })).rejects.toThrow('503');
      restore();
      await Promise.all([data.preload(week), data.preloadSummaries()]);
      expect(data.projectView().toArray).toHaveLength(1);
    });

    it.each([0, 6])('loader보다 먼저 그려진 화면이 열다 실패했어도 %i분 뒤 다시 열면 열린다', async (minutes) => {
      vi.useFakeTimers();
      const { data, restore } = shortOutage();
      const drawn = Promise.allSettled([data.projectView().preload(), data.summaryView().preload()]);
      await vi.advanceTimersByTimeAsync(0);
      expect((await drawn).map(({ status }) => status)).toEqual(['rejected', 'rejected']);
      await vi.advanceTimersByTimeAsync(minutes * 60_000);
      restore();
      const opened = Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
      await vi.advanceTimersByTimeAsync(0);
      await opened;
      expect([data.projectView().size, data.summaryView().size]).toEqual([1, 1]);
    });

    it('여러 곳이 함께 다시 열어도 프로젝트는 한 번만 읽고, 다 열린 뒤에는 다시 읽지 않는다', async () => {
      const { remote, data, restore } = shortOutage();
      const openAll = () => Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries(), data.preload(week)]);
      await expect(openAll()).rejects.toThrow('503');
      await vi.waitFor(() => expect(data.taskView(week).status).toBe('error'));
      restore();
      await openAll();
      await openAll();
      const kinds = vi.mocked(remote.transport.snapshot).mock.calls.map(([scope]) => scope.kind);
      expect(kinds.sort()).toEqual(['projects', 'range']);
    });

    it('실패한 사이 다른 범위가 가져온 프로젝트가 서버에서 바뀌었어도 새로 읽은 것으로 바뀐다', async () => {
      const remote = server();
      const gone: Project = { id: 'p2', name: '지워질 것', color: 'mint' };
      const renamed: Project = { ...project, name: '새 이름' };
      vi.mocked(remote.transport.snapshot).mockImplementation(async ({ kind }) => {
        if (kind === 'projects') throw down();
        return { tasks: [task], projects: [project, gone], cursor: 1 };
      });
      const data = make(remote.transport);
      await expect(Promise.all([data.preload({ kind: 'projects' }), data.preload(week)])).rejects.toThrow('503');
      await vi.waitFor(() => expect(data.taskView(week).status).toBe('ready'));
      vi.mocked(remote.transport.snapshot).mockResolvedValue({ tasks: [task], projects: [renamed], cursor: 2 });
      await data.preload(week);
      expect(data.projectView().toArray).toMatchObject([renamed]);
    });

    it('다시 여는 집계를 읽는 중에 저장해도 열리고, 저장까지 센 값을 보여 준다', async () => {
      const { remote, data, restore } = shortOutage();
      await expect(data.preloadSummaries()).rejects.toThrow('503');
      restore();
      const beforeSave = deferred<{ projects: ProjectSummary[] }>();
      vi.mocked(remote.transport.summaries).mockReturnValueOnce(beforeSave.promise);
      const opening = data.preloadSummaries();
      await vi.waitFor(() => expect(remote.transport.summaries).toHaveBeenCalledTimes(1));
      await data.commands.setTaskStatus({ taskId: task.id, status: 'done', task });
      vi.mocked(remote.transport.summaries).mockResolvedValue({ projects: [{ ...summary, doneCount: 1 }] });
      beforeSave.resolve({ projects: [summary] });
      await opening;
      expect(data.summaryView().toArray).toMatchObject([{ doneCount: 1 }]);
      expect(remote.transport.summaries).toHaveBeenCalledTimes(2);
    });

    it('다시 여는 집계가 프로젝트를 기다리는 중에 다른 기기의 변경을 받아도 열린다', async () => {
      const remote = server();
      const working = server();
      vi.mocked(remote.transport.snapshot).mockImplementation(async (scope, signal) => {
        if (scope.kind === 'projects') throw down();
        return working.transport.snapshot(scope, signal);
      });
      const data = make(remote.transport);
      await expect(Promise.all([data.preload({ kind: 'projects' }), data.preload(week)])).rejects.toThrow('503');
      await vi.waitFor(() => expect(data.taskView(week).status).toBe('ready'));
      await expect(data.preloadSummaries()).rejects.toThrow('503');
      const late = deferred<TaskRangeResponse>();
      vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
      const opening = data.preloadSummaries();
      const changed: TaskChange = { ...task, status: 'done', version: 2, syncSeq: 2, deleted: false };
      vi.mocked(remote.transport.changes).mockResolvedValueOnce({ tasks: [changed], projects: [], cursor: 2, hasMore: false });
      await data.pull();
      late.resolve({ tasks: [], projects: [project], cursor: 2 });
      await opening;
      expect(data.tasks.get(task.id)?.status).toBe('done');
      expect(remote.transport.summaries).toHaveBeenCalledTimes(1);
    });

    it('다시 여는 중에 세션이 끝나면 거절하고 더 요청하지 않는다', async () => {
      const { remote, data, restore } = shortOutage();
      await expect(data.preloadSummaries()).rejects.toThrow('503');
      restore();
      const late = deferred<TaskRangeResponse>();
      vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
      const opening = Promise.allSettled([
        data.preload({ kind: 'projects' }),
        data.preloadSummaries(),
        data.commands.setTaskStatus({ taskId: task.id, status: 'done', task }),
      ]);
      await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(1));
      await data.dispose();
      late.resolve({ tasks: [], projects: [project], cursor: 1 });
      expect((await opening).map(({ status }) => status)).toEqual(['rejected', 'rejected', 'rejected']);
      expect(remote.transport.snapshot).toHaveBeenCalledTimes(1);
      expect(remote.transport.summaries).not.toHaveBeenCalled();
      expect(remote.transport.update).not.toHaveBeenCalled();
    });

    it('이미 열린 화면은 다시 열어도 읽지 않는다', async () => {
      const remote = server();
      const data = make(remote.transport);
      const openAll = () => Promise.all([data.preload(week), data.preloadSummaries()]);
      await openAll();
      await openAll();
      expect(remote.transport.snapshot).toHaveBeenCalledTimes(2);
      expect(remote.transport.summaries).toHaveBeenCalledTimes(1);
    });
  });

  it('세션 종료 후 늦은 응답을 거부하고 새 사용자 데이터와 격리한다', async () => {
    const remote = server();
    const response = deferred<{ task: Task }>();
    remote.transport.update = () => response.promise;
    const data = make(remote.transport);
    await data.preload(week);
    const mutation = data.commands.renameTask({ taskId: task.id, title: '늦은 저장' });
    const failed = expect(mutation).rejects.toThrow();
    await vi.waitFor(() => expect(data.tasks.get(task.id)?.title).toBe('늦은 저장'));
    await data.dispose();
    response.resolve({ task: { ...task, title: '늦은 저장', version: 2 } });
    await failed;
    expect(data.tasks.size).toBe(0);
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

  it('저장하는 중에 세션이 끝나면 낙관적 변경만 되돌리고, 보던 업무를 원본에서 빼지 않는다 (T274)', async () => {
    const remote = server();
    vi.mocked(remote.transport.update).mockImplementationOnce(
      (_input, signal) =>
        new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
    );
    const data = make(remote.transport, { initial: seed });
    const view = createLiveQueryCollection({ query: taskQuery(data, week), startSync: true });
    await view.preload();
    const changes: string[] = [];
    view.subscribeChanges((batch) => changes.push(...batch.map(({ type }) => type)));
    const saving = expect(data.commands.setTaskStatus({ taskId: task.id, status: 'done' })).rejects.toThrow();
    await vi.waitFor(() => expect(remote.transport.update).toHaveBeenCalledTimes(1));
    changes.length = 0;
    await data.dispose();
    await saving;
    expect(changes).toEqual(['update']);
    await view.cleanup();
  });

  it('업무 원본을 열지 않은 채 세션을 끝내도 초기 범위의 타이머가 남지 않는다 (T274)', async () => {
    vi.useFakeTimers();
    const data = make(server().transport, { initial: { ...seed, tasks: [], scopes: [{ kind: 'projects' }] } });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await data.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('마지막 구독이 끝나면 GC가 데이터와 SSE를 정리한다', async () => {
    vi.useFakeTimers();
    const remote = server();
    const data = make(remote.transport, { realtime: true, gcTime: 100 });
    await data.preload(week);
    await data.pull();
    expect(remote.transport.subscribe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(350);
    expect(data.tasks.size).toBe(0);
    expect(data.projects.size).toBe(0);
    expect(remote.close).toHaveBeenCalledTimes(1);
    remote.change({ title: 'GC 이후 최신 제목' });
    await data.preload(week);
    expect(data.tasks.get(task.id)?.title).toBe('GC 이후 최신 제목');
    expect(remote.transport.subscribe).toHaveBeenCalledTimes(2);
  });
  it('SSE는 원본 둘 중 하나가 남아 있는 동안 닫지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    await data.taskView(week).cleanup();
    await data.tasks.cleanup();
    expect(remote.close).not.toHaveBeenCalled();
    await closeSources(data);
    expect(remote.close).toHaveBeenCalledTimes(1);
  });
  it('세션을 끝내면 SSE를 바로 닫고, 받던 델타가 실패해도 알리거나 다시 시도하지 않는다', async () => {
    vi.useFakeTimers();
    const remote = server();
    const response = deferred<SyncChangesResponse>();
    vi.mocked(remote.transport.changes).mockReturnValueOnce(response.promise);
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    await vi.advanceTimersByTimeAsync(0);
    expect(remote.transport.changes).toHaveBeenCalledTimes(1);

    const disposing = data.dispose();
    expect(remote.close).toHaveBeenCalledTimes(1);
    response.reject(new Error('끊김'));
    await disposing;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(data.syncError.get()).toBeNull();
    expect(remote.transport.changes).toHaveBeenCalledTimes(1);
  });
  it('세션을 끝내는 중에 부른 pull은 델타를 읽지 않고 실패 없이 끝난다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const disposing = data.dispose();
    await data.pull();
    await disposing;
    expect(remote.transport.changes).not.toHaveBeenCalled();
  });
  it('원본을 정리한 뒤 서버에 바뀐 것이 없어도 다시 열면 같은 행이 돌아온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    await closeSources(data);
    expect(data.tasks.size).toBe(0);
    expect(data.projects.size).toBe(0);
    await data.preload(week);
    expect(data.tasks.get(task.id)).toMatchObject(task);
    expect(data.projects.get(project.id)).toMatchObject(project);
  });
  it('서버 초기 데이터로 시작한 원본을 정리하고 다시 열면 서버에 지금 있는 행만 보인다', async () => {
    const remote = server(10);
    const data = make(remote.transport, { initial: seed });
    await data.preload(week);
    await closeSources(data);
    remote.transport.snapshot = async () => ({ tasks: [], projects: [], cursor: 12 });
    await data.preload(week);
    expect(data.tasks.size).toBe(0);
    expect(data.projects.size).toBe(0);
  });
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
  it('연속 액션의 서버 요청 순서를 보존하고 앞선 실패만 롤백한다', async () => {
    const remote = server();
    const first = deferred<{ task: Task }>();
    remote.transport.update = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValueOnce({ task: { ...task, title: '나중 제목', version: 2 } });
    const data = make(remote.transport);
    await data.preload(week);
    const a = data.commands.setTaskStatus({ taskId: task.id, status: 'done' });
    const rejected = expect(a).rejects.toThrow('앞선 요청 실패');
    const b = data.commands.renameTask({ taskId: task.id, title: '나중 제목' });
    await vi.waitFor(() => expect(data.tasks.get(task.id)).toMatchObject({ status: 'done', title: '나중 제목' }));
    expect(remote.transport.update).toHaveBeenCalledTimes(1);
    first.reject(new Error('앞선 요청 실패'));
    await rejected;
    await b;
    expect(data.tasks.get(task.id)).toMatchObject({ status: 'todo', title: '나중 제목', version: 2 });
  });

  it('진행 중 액션은 화면 구독이 없어도 GC에 중단되지 않는다', async () => {
    vi.useFakeTimers();
    const remote = server();
    const response = deferred<{ task: Task }>();
    remote.transport.update = () => response.promise;
    const data = make(remote.transport, { gcTime: 100 });
    await data.preload(week);
    const mutation = data.commands.renameTask({ taskId: task.id, title: '저장 중' });
    await vi.advanceTimersByTimeAsync(150);
    expect(data.tasks.get(task.id)?.title).toBe('저장 중');
    expect(data.tasks.status).not.toBe('cleaned-up');
    response.resolve({ task: { ...task, title: '저장 중', version: 2 } });
    await mutation;
    await vi.advanceTimersByTimeAsync(150);
    expect(data.tasks.size).toBe(0);
    expect(data.tasks.status).toBe('cleaned-up');
  });

  it('실패한 수정 액션도 끝나면 GC를 막지 않는다', async () => {
    vi.useFakeTimers();
    const remote = server();
    const response = deferred<{ task: Task }>();
    remote.transport.update = () => response.promise;
    const data = make(remote.transport, { gcTime: 100 });
    await data.preload(week);
    const mutation = data.commands.renameTask({ taskId: task.id, title: '저장 중' });
    const rejected = expect(mutation).rejects.toThrow('저장 실패');
    await vi.advanceTimersByTimeAsync(150);
    expect(data.tasks.status).not.toBe('cleaned-up');
    response.reject(new Error('저장 실패'));
    await rejected;
    await vi.advanceTimersByTimeAsync(150);
    expect(data.tasks.size).toBe(0);
    expect(data.tasks.status).toBe('cleaned-up');
  });

  it('실패한 생성 액션도 끝나면 GC를 막지 않는다', async () => {
    vi.useFakeTimers();
    const remote = server();
    const response = deferred<{ task: Task }>();
    remote.transport.create = () => response.promise;
    const data = make(remote.transport, { gcTime: 100 });
    await data.preload(week);
    const mutation = data.commands.createTask({
      id: 't2',
      projectId: null,
      title: '새 일',
      date: '2026-09-16',
      startAt: '10:00',
      durationMin: 30,
    });
    const rejected = expect(mutation).rejects.toThrow('생성 실패');
    await vi.advanceTimersByTimeAsync(150);
    expect(data.tasks.status).not.toBe('cleaned-up');
    response.reject(new Error('생성 실패'));
    await rejected;
    await vi.advanceTimersByTimeAsync(150);
    expect(data.tasks.size).toBe(0);
    expect(data.tasks.status).toBe('cleaned-up');
  });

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

  it('데이터를 읽지 않은 SSR 화면의 복원은 빈 프로젝트를 확정하지 않는다', async () => {
    const remote = server();
    const unused = make(remote.transport);
    const restored = make(remote.transport, { initial: unused.dehydrate() });
    await restored.preload({ kind: 'projects' });
    expect(restored.projects.get(project.id)).toMatchObject(project);
    expect(remote.transport.snapshot).toHaveBeenCalledTimes(1);
  });
  it.each([
    { name: 'task', row: { ...task, title: 'mark-title', startAt: 'mark-start' }, problem: 'startAt: iso_time' },
    { name: 'project', row: { ...project, name: 'mark-name', color: 'mark-color' }, problem: 'color: picklist' },
  ])('SSR로 넘길 값이 스키마에 맞지 않으면 값 없이 칸과 규칙만 알린다 ($name)', async ({ name, row, problem }) => {
    const remote = server();
    remote.transport.snapshot = async () => ({
      tasks: name === 'task' ? [row as Task] : [task],
      projects: name === 'project' ? [row as Project] : [project],
      cursor: 1,
    });
    const data = make(remote.transport);
    await data.preload(week);
    const dehydrate = vi.fn(data.dehydrate);
    expect(dehydrate).toThrow(`${name} 스키마에 맞지 않습니다: ${problem}`);
    expect(inspect(dehydrate.mock.results[0]?.value, { depth: null, showHidden: true })).not.toContain('mark-');
  });

  it.each([
    { source: '스냅샷', initial: undefined, remoteChange: false },
    { source: '델타', initial: undefined, remoteChange: true },
    { source: '서버 초기 데이터', initial: seed, remoteChange: false },
  ])('커서가 버전보다 커도 내 수정의 응답을 반영한다 (받은 길: $source)', async ({ initial, remoteChange }) => {
    const remote = server(10);
    const data = make(remote.transport, { initial });
    await data.preload(week);
    if (remoteChange) {
      remote.change({ title: '다른 기기의 제목' });
      await data.pull();
    }
    await data.commands.renameTask({ taskId: task.id, title: '내 제목' });
    expect(data.tasks.get(task.id)?.title).toBe('내 제목');
  });

  it('늦은 저장 응답보다 새 원격 버전을 우선한다', async () => {
    const remote = server();
    const response = deferred<{ task: Task }>();
    remote.transport.update = () => response.promise;
    const data = make(remote.transport);
    await data.preload(week);
    const mutation = data.commands.setTaskStatus({ taskId: task.id, status: 'done' });
    await vi.waitFor(() => expect(data.tasks.get(task.id)?.status).toBe('done'));
    remote.change({ status: 'done' }); // 이 액션이 서버에서 완료됨. 응답만 지연된다.
    remote.change({ title: '더 새로운 원격 변경', status: 'doing' });
    const pulling = data.pull();
    await vi.waitFor(() => expect(remote.transport.changes).toHaveBeenCalled());
    response.resolve({ task: { ...task, status: 'done', version: 2 } });
    await Promise.all([mutation, pulling]);
    expect(data.tasks.get(task.id)).toMatchObject({ title: '더 새로운 원격 변경', status: 'doing', version: 3 });
  });
  it('늦게 온 프로젝트 생성 응답이 먼저 반영된 더 새 원격 변경을 되돌리지 않는다', async () => {
    const remote = server();
    const created: Project = { id: 'p2', name: '새 프로젝트', color: 'mint' };
    const response = deferred<{ project: Project; syncSeq: number }>();
    remote.transport.createProject = vi.fn(() => response.promise);
    const data = make(remote.transport);
    await data.preload(week);
    const creating = data.commands.createProject(created);
    await vi.waitFor(() => expect(remote.transport.createProject).toHaveBeenCalled());
    remote.transport.changes = vi.fn(async () => ({
      tasks: [],
      projects: [{ ...created, name: '다른 기기의 이름', syncSeq: 3, deleted: false }],
      cursor: 3,
      hasMore: false,
    }));
    await data.pull();
    response.resolve({ project: created, syncSeq: 2 });
    await creating;
    expect(data.projects.get('p2')).toMatchObject({ name: '다른 기기의 이름' });
  });
  it('늦게 온 프로젝트 생성 응답이 먼저 읽은 더 새 스냅샷을 되돌리지 않는다', async () => {
    const remote = server();
    const created: Project = { id: 'p2', name: '새 프로젝트', color: 'mint' };
    const response = deferred<{ project: Project; syncSeq: number }>();
    remote.transport.createProject = vi.fn(() => response.promise);
    const data = make(remote.transport);
    await data.preload(week);
    const creating = data.commands.createProject(created);
    await vi.waitFor(() => expect(remote.transport.createProject).toHaveBeenCalled());
    vi.mocked(remote.transport.snapshot).mockResolvedValueOnce({
      tasks: [],
      projects: [project, { ...created, name: '다른 기기의 이름' }],
      cursor: 3,
    });
    await data.preload({ kind: 'project', projectId: 'p2' });
    response.resolve({ project: created, syncSeq: 2 });
    await creating;
    expect(data.projects.get('p2')).toMatchObject({ name: '다른 기기의 이름' });
  });
  it('시간만 바꿀 때 아직 받지 못한 원격 날짜 변경을 덮어쓰지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.change({ date: '2026-09-18' });
    await data.commands.rescheduleTask({ taskId: task.id, startAt: '10:00', durationMin: 60 });
    expect(data.tasks.get(task.id)).toMatchObject({ date: '2026-09-18', startAt: '10:00', durationMin: 60 });
  });
  it('잘못된 일정은 원본을 바꾸거나 API를 호출하지 않고 실패한다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    await expect(data.commands.rescheduleTask({ taskId: task.id, startAt: '10:00', durationMin: 0 })).rejects.toThrow();
    expect(data.tasks.get(task.id)).toMatchObject({ startAt: '09:00', durationMin: 30 });
    expect(remote.transport.update).not.toHaveBeenCalled();
  });
});

it('업무 액션과 원격 델타가 집계 DB 구독을 함께 갱신한다', async () => {
  const remote = server();
  remote.transport.summaries = vi.fn(async () => ({
    projects: [{ ...project, totalCount: 100, doneCount: remote.rows.get('t1')?.status === 'done' ? 21 : 20 }],
  }));
  const data = make(remote.transport);
  await Promise.all([data.preload(week), data.preloadSummaries()]);
  const view = data.summaryView();
  const subscription = view.subscribeChanges(() => {});
  try {
    expect([...view.values()][0]?.doneCount).toBe(20);
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect([...view.values()][0]?.doneCount).toBe(21));
    remote.change({ status: 'todo' });
    await data.pull();
    await vi.waitFor(() => expect([...view.values()][0]?.doneCount).toBe(20));
    expect([...view.values()][0]?.totalCount).toBe(100);
  } finally {
    subscription.unsubscribe();
  }
});

it('세션을 끝내면 집계가 걸어 둔 창 복귀·재연결 구독을 남기지 않는다 (T290)', async () => {
  const data = make(server().transport);
  expect([focusManager.hasListeners(), onlineManager.hasListeners()]).toEqual([true, true]);
  await data.dispose();
  expect([focusManager.hasListeners(), onlineManager.hasListeners()]).toEqual([false, false]);
});

it('세션을 끝내면 받는 중이던 집계 요청을 바로 끊는다 (T290)', async () => {
  const remote = server();
  const signals: AbortSignal[] = [];
  const unanswered = (signal: AbortSignal) => {
    signals.push(signal);
    return new Promise<never>(() => {});
  };
  remote.transport.summaries = unanswered;
  remote.transport.insights = (_input, signal) => unanswered(signal);
  const data = make(remote.transport);
  void data.preloadSummaries().catch(() => {});
  void data.insights.client.prefetchQuery(data.insights.options({ today: '2026-09-16', days: 28 }));
  await vi.waitFor(() => expect(signals.map(({ aborted }) => aborted)).toEqual([false, false]));
  void data.dispose();
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, true]);
});

it('세션을 끝내는 동안 화면의 집계를 SSR로 받은 값으로 되돌리지 않는다 (T290)', async () => {
  const remote = server();
  remote.transport.summaries = async () => ({ projects: [{ ...project, totalCount: 1, doneCount: 1 }] });
  const data = make(remote.transport, { initial: { ...seed, summaries: [{ ...project, totalCount: 1, doneCount: 0 }] } });
  await data.preloadSummaries();
  const view = data.summaryView();
  const shown: number[] = [];
  const subscription = view.subscribeChanges(() => {
    for (const { doneCount } of view.values()) shown.push(doneCount);
  });
  await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
  await vi.waitFor(() => expect(shown).toEqual([1]));
  await data.dispose();
  expect(shown).toEqual([1]);
  subscription.unsubscribe();
});

describe('프로젝트 집계', () => {
  function countingSummaries(remote: ReturnType<typeof server>) {
    const summaries = vi.fn(async () => ({
      projects: [{ ...project, totalCount: 1, doneCount: remote.rows.get(task.id)?.status === 'done' ? 1 : 0 }],
    }));
    remote.transport.summaries = summaries;
    return summaries;
  }

  function watchSummaries(data: TaskServerCache) {
    const view = data.summaryView();
    const subscription = view.subscribeChanges(() => {});
    return { view, unsubscribe: () => subscription.unsubscribe() };
  }

  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('SSR로 받은 집계는 브라우저에서 다시 부르지 않는다', async () => {
    const remote = server();
    const summaries = countingSummaries(remote);
    const ssr = make(remote.transport);
    await Promise.all([ssr.preload({ kind: 'projects' }), ssr.preloadSummaries()]);
    const initial = ssr.dehydrate();
    summaries.mockClear();
    const browser = make(remote.transport, { initial });
    const { view, unsubscribe } = watchSummaries(browser);
    try {
      await browser.preloadSummaries();
      await settled();
      expect([...view.values()][0]?.doneCount).toBe(0);
      expect(summaries).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('바뀐 것이 없으면 창으로 돌아오거나 네트워크가 다시 붙어도 집계를 다시 부르지 않는다', async () => {
    const remote = server();
    const summaries = countingSummaries(remote);
    const data = make(remote.transport);
    await Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
    const { unsubscribe } = watchSummaries(data);
    try {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await settled();
      expect(summaries).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      focusManager.setFocused(undefined);
      onlineManager.setOnline(true);
    }
  });

  it('내가 만든 프로젝트가 델타로 돌아오면 생성이 다시 부른 집계를 또 부르지 않고, 그 뒤 다른 기기의 변경은 다시 부른다', async () => {
    const remote = server();
    const summaries = countingSummaries(remote);
    const data = make(remote.transport);
    await Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
    const { unsubscribe } = watchSummaries(data);
    try {
      const created = await data.commands.createProject({ id: 'p2', name: '새 프로젝트', color: 'mint' });
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(2));
      remote.transport.changes = vi.fn(async () => ({
        tasks: [],
        projects: [{ ...created, syncSeq: 2, deleted: false }],
        cursor: 2,
        hasMore: false,
      }));
      await data.pull();
      await settled();
      expect(summaries).toHaveBeenCalledTimes(2);
      remote.transport.changes = vi.fn(async () => ({
        tasks: [],
        projects: [{ ...created, name: '다른 기기의 이름', syncSeq: 3, deleted: false }],
        cursor: 3,
        hasMore: false,
      }));
      await data.pull();
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(3));
    } finally {
      unsubscribe();
    }
  });

  it.each([
    { order: '뒤', otherSeq: 4 },
    { order: '앞', otherSeq: 2 },
  ])('한 델타에서 다른 기기의 변경이 내 프로젝트의 $order 쪽에 와도 다시 부른다 (T290)', async ({ otherSeq }) => {
    const remote = server();
    const summaries = countingSummaries(remote);
    vi.mocked(remote.transport.createProject).mockImplementation(async (input) => ({ project: input, syncSeq: 3 }));
    const data = make(remote.transport);
    await Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
    const { unsubscribe } = watchSummaries(data);
    try {
      const created = await data.commands.createProject({ id: 'p2', name: '새 프로젝트', color: 'mint' });
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(2));
      const mine = { ...created, syncSeq: 3, deleted: false };
      const other = { ...project, name: '다른 기기의 이름', syncSeq: otherSeq, deleted: false };
      vi.mocked(remote.transport.changes).mockResolvedValueOnce({
        tasks: [],
        projects: [mine, other].sort((a, b) => a.syncSeq - b.syncSeq),
        cursor: 4,
        hasMore: false,
      });
      await data.pull();
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(3));
    } finally {
      unsubscribe();
    }
  });

  it('프로젝트 원본보다 먼저 집계를 부르면 원본 커서가 생긴 뒤에 읽는다', async () => {
    const remote = server();
    countingSummaries(remote);
    const snapshotGate = deferred<void>();
    const snapshot = remote.transport.snapshot;
    remote.transport.snapshot = vi.fn(async (scope, signal) => {
      await snapshotGate.promise;
      return snapshot(scope, signal);
    });
    const data = make(remote.transport);
    const { view, unsubscribe } = watchSummaries(data);
    try {
      const loading = Promise.all([data.preload({ kind: 'projects' }), data.preloadSummaries()]);
      await settled();
      remote.change({ status: 'done' });
      snapshotGate.resolve();
      await loading;
      await data.pull();
      await vi.waitFor(() => expect([...view.values()][0]?.doneCount).toBe(1));
    } finally {
      unsubscribe();
    }
  });

  it('집계를 처음 불러오는 중에 원격 변경이 반영되면 변경 뒤 결과를 보여 준다', async () => {
    const remote = server();
    const summaries = countingSummaries(remote);
    const stale = deferred<void>();
    const latest = summaries.getMockImplementation();
    summaries.mockImplementationOnce(async () => {
      const before = await latest?.();
      await stale.promise;
      return before ?? { projects: [] };
    });
    const data = make(remote.transport);
    await data.preload({ kind: 'projects' });
    const { view, unsubscribe } = watchSummaries(data);
    try {
      const loading = data.preloadSummaries();
      await vi.waitFor(() => expect(summaries).toHaveBeenCalledTimes(1));
      remote.change({ status: 'done' });
      await data.pull();
      stale.resolve();
      await loading;
      await vi.waitFor(() => expect([...view.values()][0]?.doneCount).toBe(1));
      expect(summaries).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });
});

describe('패턴 인사이트 집계', () => {
  const overdue: Task = { ...task, id: 'old', title: '밀린 일', date: '2026-08-01', version: 1 };
  const input = { today: '2026-09-16', days: 28 } as const;

  const unsubscribes: Array<() => void> = [];
  afterEach(() => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  });

  /** 보고 있는 화면처럼 인사이트를 구독한다. 비활성 Query는 무효화돼도 다시 불러오지 않는다. */
  function watch(data: TaskServerCache) {
    const observer = new QueryObserver(data.insights.client, data.insights.options(input));
    const unsubscribe = observer.subscribe(() => {});
    unsubscribes.push(unsubscribe);
    return observer;
  }

  it('입력(today, days)을 그대로 서버에 보내고 입력별로 캐시한다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.insights.client.fetchQuery(data.insights.options(input));
    await data.insights.client.fetchQuery(data.insights.options(input));
    await data.insights.client.fetchQuery(data.insights.options({ ...input, days: 7 }));
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
    expect(remote.transport.insights).toHaveBeenNthCalledWith(1, input, expect.any(AbortSignal));
    expect(remote.transport.insights).toHaveBeenNthCalledWith(2, { ...input, days: 7 }, expect.any(AbortSignal));
  });

  it('바뀐 것이 없으면 화면에 다시 들어오거나 창으로 돌아와도 인사이트를 다시 부르지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const first = watch(data);
    await vi.waitFor(() => expect(first.getCurrentResult().isSuccess).toBe(true));
    unsubscribes.splice(-1)[0]?.();
    watch(data);
    try {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(data.insights.client.isFetching()).toBe(0);
      expect(remote.transport.insights).toHaveBeenCalledTimes(1);
    } finally {
      focusManager.setFocused(undefined);
    }
  });

  it('보지 않는 동안 원격 변경이 반영됐으면 화면에 다시 들어올 때 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const first = watch(data);
    await vi.waitFor(() => expect(first.getCurrentResult().isSuccess).toBe(true));
    unsubscribes.splice(-1)[0]?.();
    remote.change({ status: 'done' });
    await data.pull();
    expect(remote.transport.insights).toHaveBeenCalledTimes(1);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('보고 있는 인사이트를 처음 불러오는 중에 원격 변경이 반영되면 변경 뒤 결과를 보여 준다', async () => {
    const remote = server();
    const stale = deferred<typeof EMPTY_INSIGHTS>();
    const latest = { ...EMPTY_INSIGHTS, insufficient: false };
    remote.transport.insights = vi
      .fn()
      .mockImplementationOnce(() => stale.promise)
      .mockImplementation(async () => latest);
    const data = make(remote.transport);
    await data.preload(week);
    const observer = watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    await data.pull();
    stale.resolve(EMPTY_INSIGHTS);
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    expect(observer.getCurrentResult().data).toBe(latest);
  });

  it('보지 않는 인사이트를 처음 불러오는 중에 원격 변경이 반영되면 화면에 들어올 때 다시 불러온다', async () => {
    const remote = server();
    const stale = deferred<typeof EMPTY_INSIGHTS>();
    const latest = { ...EMPTY_INSIGHTS, insufficient: false };
    remote.transport.insights = vi
      .fn()
      .mockImplementationOnce(() => stale.promise)
      .mockImplementation(async () => latest);
    const data = make(remote.transport);
    await data.preload(week);
    void data.insights.client.prefetchQuery(data.insights.options(input));
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    await data.pull();
    stale.resolve(EMPTY_INSIGHTS);
    await vi.waitFor(() => expect(data.insights.client.isFetching()).toBe(0));
    const observer = watch(data);
    await vi.waitFor(() => expect(observer.getCurrentResult().isSuccess).toBe(true));
    expect(observer.getCurrentResult().data).toBe(latest);
  });

  it('업무 액션이 끝나면 보고 있는 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('다른 기기의 변경(델타)이 반영되면 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.pull(); // 변경 없음 — 다시 불러오지 않는다
    expect(remote.transport.insights).toHaveBeenCalledTimes(1);
    remote.change({ status: 'done' });
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('인사이트를 다시 부르게 한 변경은 다음 델타에서 다시 세지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    await data.pull();
    await new Promise((resolve) => setTimeout(resolve));
    expect(remote.transport.changes).toHaveBeenCalledTimes(2);
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
  });

  it('내 업무 액션이 델타로 돌아오면 액션이 이미 다시 부른 인사이트를 또 부르지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    await data.pull();
    expect(remote.transport.changes).toHaveLastResolvedWith(
      expect.objectContaining({ tasks: [expect.objectContaining({ id: 't1', version: 2 })] }),
    );
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
  });

  it.each([
    { order: '뒤', otherSeq: 4 },
    { order: '앞', otherSeq: 2 },
  ])('한 델타에서 다른 기기의 변경이 내 변경의 $order 쪽에 와도 다시 불러온다 (T290)', async ({ otherSeq }) => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    const mine = { ...task, status: 'done' as const, version: 2, syncSeq: 3, deleted: false };
    const other = { ...overdue, title: '다른 기기의 제목', version: 2, syncSeq: otherSeq, deleted: false };
    vi.mocked(remote.transport.changes).mockResolvedValueOnce({
      tasks: [mine, other].sort((a, b) => a.syncSeq - b.syncSeq),
      projects: [],
      cursor: 4,
      hasMore: false,
    });
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(3));
  });

  function holdAnswers(remote: ReturnType<typeof server>) {
    const answer = deferred<void>();
    const save = vi.mocked(remote.transport.update);
    remote.transport.update = async (request, signal) => {
      const saved = await save(request, signal);
      await answer.promise;
      return saved;
    };
    return { save, release: () => answer.resolve() };
  }

  it('저장의 답보다 델타가 먼저 와도, 답이 온 뒤에 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    const { save, release } = holdAnswers(remote);
    const saving = data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const pulling = data.pull();
    await vi.waitFor(() => expect(data.reportedVersions.get().get('t1')).toBe(2));
    vi.mocked(remote.transport.insights).mockClear();
    release();
    await Promise.all([saving, pulling]);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalled());
  });

  it('저장의 답이 다른 기기의 더 새로운 변경보다 늦게 와도 알린 버전을 낮추지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    const { save, release } = holdAnswers(remote);
    const saving = data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    remote.change({ title: '다른 기기의 제목' });
    const pulling = data.pull();
    await vi.waitFor(() => expect(data.reportedVersions.get().get('t1')).toBe(3));
    release();
    await Promise.all([saving, pulling]);
    expect(data.reportedVersions.get().get('t1')).toBe(3);
  });

  it('내 저장보다 먼저 읽은 델타가 저장의 답보다 늦게 와도 알린 버전을 낮추지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    remote.change({ title: '다른 기기의 제목' });
    const arrival = deferred<void>();
    const readDelta = vi.mocked(remote.transport.changes);
    remote.transport.changes = async (request, signal) => {
      const delta = await readDelta(request, signal);
      await arrival.promise;
      return delta;
    };
    const pulling = data.pull();
    await vi.waitFor(() => expect(readDelta).toHaveBeenCalledTimes(1));
    await data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    expect(data.reportedVersions.get().get('t1')).toBe(3);
    arrival.resolve();
    await pulling;
    expect(data.reportedVersions.get().get('t1')).toBe(3);
  });

  it('내가 지운 업무가 델타로 돌아오면 인사이트를 다시 불러오지 않는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await data.commands.deleteTask({ taskId: 't1' });
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    await data.pull();
    expect(remote.transport.changes).toHaveLastResolvedWith(
      expect.objectContaining({ tasks: [expect.objectContaining({ id: 't1', deleted: true })] }),
    );
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
  });

  it('화면 범위 밖 업무가 다른 기기에서 바뀌어도 인사이트를 다시 불러온다', async () => {
    const remote = server();
    remote.rows.set(overdue.id, { ...overdue, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await remote.transport.update({ id: overdue.id, patch: { title: '다른 기기의 제목' } }, new AbortController().signal);
    await data.pull();
    expect(data.tasks.has(overdue.id)).toBe(false);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('여러 페이지로 이어받아도 인사이트는 끝나고 한 번만 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    vi.mocked(remote.transport.changes)
      .mockResolvedValueOnce({
        tasks: [{ ...task, status: 'done', version: 2, syncSeq: 2, deleted: false }],
        projects: [],
        cursor: 2,
        hasMore: true,
      })
      .mockResolvedValueOnce({
        tasks: [{ ...task, id: 't2', syncSeq: 3, deleted: false }],
        projects: [],
        cursor: 3,
        hasMore: true,
      })
      .mockResolvedValueOnce({ tasks: [], projects: [], cursor: 4, hasMore: false });

    await data.pull();

    expect(remote.transport.changes).toHaveBeenCalledTimes(3);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('이어받다 중간 페이지가 실패해도 이미 반영한 변경으로 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    const failure = new Error('network');
    vi.mocked(remote.transport.changes)
      .mockResolvedValueOnce({
        tasks: [{ ...task, status: 'done', version: 2, syncSeq: 2, deleted: false }],
        projects: [],
        cursor: 2,
        hasMore: true,
      })
      .mockRejectedValueOnce(failure);

    await expect(data.pull()).rejects.toBe(failure);

    expect(data.tasks.get(task.id)?.status).toBe('done');
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('델타를 반영하다 실패해도 인사이트를 다시 불러오고, 같은 델타를 다시 받으면 반영만 한다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.change({ status: 'done' });
    const failure = new Error('반영 실패');
    const unreadable = {
      ...project,
      syncSeq: 0,
      deleted: false,
      get name(): string {
        throw failure;
      },
    };
    const readDelta = remote.transport.changes;
    remote.transport.changes = async (request, signal) => ({
      ...(await readDelta(request, signal)),
      projects: [unreadable],
    });

    await expect(data.pull()).rejects.toBe(failure);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
    expect(data.reportedVersions.get().get('t1')).toBe(2);

    remote.transport.changes = readDelta;
    await data.pull();
    await new Promise((resolve) => setTimeout(resolve));
    expect(readDelta).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 1 }), expect.any(AbortSignal));
    expect(data.tasks.get('t1')?.status).toBe('done');
    expect(remote.transport.insights).toHaveBeenCalledTimes(2);
  });

  it('델타에 프로젝트 변경이 있으면 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    remote.transport.changes = vi.fn(async () => ({
      tasks: [],
      projects: [{ ...project, name: '다른 기기의 이름', syncSeq: 2, deleted: false }],
      cursor: 2,
      hasMore: false,
    }));
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('다른 범위를 먼저 불러온 뒤 같은 원격 변경이 델타로 오면 인사이트를 다시 불러온다', async () => {
    const remote = server();
    const nextWeek: TaskScope = { kind: 'range', from: '2026-09-21', to: '2026-09-27' };
    const later: Task = { ...task, id: 'later', date: '2026-09-22', version: 1 };
    remote.rows.set(later.id, { ...later, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await remote.transport.update({ id: later.id, patch: { status: 'done' } }, new AbortController().signal);
    await data.preload(nextWeek);
    expect(data.tasks.get(later.id)?.status).toBe('done');
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('인사이트가 준 범위 밖 업무의 액션이 실패하면 그 버전의 델타로 인사이트를 다시 불러온다', async () => {
    const remote = server();
    remote.rows.set(overdue.id, { ...overdue, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    watch(data);
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(1));
    await remote.transport.update({ id: overdue.id, patch: { title: '다른 기기의 제목' } }, new AbortController().signal);
    remote.transport.update = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(
      data.commands.setTaskStatus({
        taskId: overdue.id,
        status: 'done',
        task: { ...overdue, title: '다른 기기의 제목', version: 2 },
      }),
    ).rejects.toThrow('offline');
    await data.pull();
    await vi.waitFor(() => expect(remote.transport.insights).toHaveBeenCalledTimes(2));
  });

  it('화면 범위 밖의 밀린 일도 서버가 준 행으로 오늘로 옮기고, 끝나면 범위 밖 행은 정리한다', async () => {
    const remote = server();
    remote.rows.set(overdue.id, { ...overdue, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    expect(data.tasks.has('old')).toBe(false);

    await data.commands.moveTaskToDate({ taskId: 'old', date: '2026-09-16', task: overdue });
    expect(remote.transport.update).toHaveBeenCalledWith({ id: 'old', patch: { date: '2026-09-16' } }, expect.any(AbortSignal));
    expect(data.tasks.get('old')).toMatchObject({ date: '2026-09-16', version: 2 }); // 이번 주 범위로 들어왔으니 유지

    await data.commands.setTaskStatus({ taskId: 'old', status: 'done', task: { ...overdue, date: '2026-09-16', version: 2 } });
    expect(remote.rows.get('old')?.status).toBe('done');
  });

  it('범위 밖 행으로 완료 처리하면 서버에 반영하고 로컬에는 남기지 않는다', async () => {
    const remote = server();
    remote.rows.set(overdue.id, { ...overdue, syncSeq: 1, deleted: false });
    const data = make(remote.transport);
    await data.preload(week);
    await data.commands.setTaskStatus({ taskId: 'old', status: 'done', task: overdue });
    expect(remote.rows.get('old')?.status).toBe('done');
    await vi.waitFor(() => expect(data.tasks.has('old')).toBe(false));
  });
});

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
    const late = deferred<TaskRangeResponse>();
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
      const labels = deferred<TaskRangeResponse>();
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
      const late = deferred<TaskRangeResponse>();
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
      expect(data.syncError.get()).toBeInstanceOf(Error);
      await vi.advanceTimersByTimeAsync(3000);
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
      expect(data.syncError.get()).toBeInstanceOf(Error);
      await vi.advanceTimersByTimeAsync(3000);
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

describe('답이 오지 않는 저장은 다른 것을 막지 않는다 (T313)', () => {
  const away: Task = { ...task, id: 'away', title: '먼 업무', date: '2026-08-01', projectId: null };
  const beside: Task = { ...task, id: 'beside', title: '옆 업무' };
  const toChange = (row: Task): TaskChange => ({ ...row, syncSeq: 1, deleted: false });
  const shown = (data: TaskServerCache) => data.taskView(week).toArray.map(({ id, title, status }) => `${id} ${title} ${status}`);

  async function whileSaving() {
    const remote = server();
    remote.rows.set(away.id, toChange(away));
    remote.rows.set(beside.id, toChange(beside));
    vi.mocked(remote.transport.create).mockImplementation(async (input) => ({ task: { ...task, ...input } }));
    const data = make(remote.transport);
    await data.preload(week);
    const seen: string[][] = [];
    data.taskView(week).subscribeChanges(() => seen.push(shown(data)));
    const answer = deferred<{ task: Task }>();
    vi.mocked(remote.transport.update).mockReturnValueOnce(answer.promise);
    const saving = data.commands.setTaskStatus({ taskId: task.id, status: 'done' }).then(
      () => '저장됨',
      () => '되돌림',
    );
    await vi.waitFor(() => expect(remote.transport.update).toHaveBeenCalledTimes(1));
    vi.mocked(remote.transport.snapshot).mockClear();
    return { remote, data, answer, saving, seen };
  }
  type Saving = Awaited<ReturnType<typeof whileSaving>>;

  const cases = [
    {
      name: '다른 화면 열기',
      run: async ({ data, remote }: Saving) => {
        await data.preload({ kind: 'task', id: away.id });
        expect(data.taskView({ kind: 'task', id: away.id }).toArray.map(({ title }) => title)).toEqual(['먼 업무']);
        expect(remote.transport.snapshot).toHaveBeenCalledTimes(1);
      },
      others: ['beside 옆 업무 todo'],
    },
    {
      name: '만들기',
      run: ({ data }: Saving) => data.commands.createTask({ ...task, id: 'new', title: '새 업무' }),
      others: ['beside 옆 업무 todo', 'new 새 업무 todo'],
    },
    { name: '지우기', run: ({ data }: Saving) => data.commands.deleteTask({ taskId: beside.id }), others: [] },
    {
      name: '다른 기기의 변경',
      run: async ({ data, remote }: Saving) => {
        vi.mocked(remote.transport.changes).mockResolvedValueOnce({
          tasks: [{ ...beside, title: '바뀐 업무', version: 2, syncSeq: 2, deleted: false }],
          projects: [],
          cursor: 2,
          hasMore: false,
        });
        await data.pull();
        expect(data.dehydrate().cursor).toBe(2);
      },
      others: ['beside 바뀐 업무 todo'],
    },
    {
      name: '다른 업무의 저장',
      run: ({ data, remote }: Saving) => {
        const saved: Task = { ...beside, title: '다른 기기가 바꾼 업무', status: 'done', version: 3 };
        vi.mocked(remote.transport.update).mockResolvedValueOnce({ task: saved });
        return data.commands.setTaskStatus({ taskId: beside.id, status: 'done' });
      },
      others: ['beside 다른 기기가 바꾼 업무 done'],
    },
  ];

  it.each(cases)('$name: 바로 끝나고, 저장 중인 값과 저장의 결과는 그대로다', async ({ run, others }) => {
    for (const end of ['저장됨', '되돌림'] as const) {
      const world = await whileSaving();
      const { data, answer, saving, seen } = world;
      await run(world);
      expect(shown(data).sort()).toEqual([...others, `${task.id} ${task.title} done`]);

      if (end === '저장됨') answer.resolve({ task: { ...task, status: 'done', version: 2 } });
      else answer.reject(new Error('timeout'));
      expect(await saving).toBe(end);
      const last = `${task.id} ${task.title} ${end === '저장됨' ? 'done' : 'todo'}`;
      await vi.waitFor(() => expect(shown(data).sort()).toEqual([...others, last]));
      expect(seen.every((rows) => rows.some((row) => row.startsWith(`${task.id} `)))).toBe(true);
    }
  });

  it.each(['성공', '실패'])('여는 중인 화면은 그사이 다른 변경이 보여도 자기 답을 기다린다 (%s)', async (end) => {
    const { data, remote, answer, saving } = await whileSaving();
    const snapshot = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(snapshot.promise);
    const settled = vi.fn();
    const opening = data.preload({ kind: 'task', id: away.id }).then(
      () => '열림',
      () => '오류',
    );
    void opening.then(settled);
    await vi.waitFor(() => expect(remote.transport.snapshot).toHaveBeenCalledTimes(1));
    await data.commands.createTask({ ...task, id: 'new', title: '새 업무' });
    await new Promise((resolve) => setTimeout(resolve));
    expect(shown(data)).toContain('new 새 업무 todo');
    expect(settled).not.toHaveBeenCalled();

    if (end === '성공') snapshot.resolve({ tasks: [away], projects: [project], cursor: 1 });
    else snapshot.reject(new Error('503'));
    expect(await opening).toBe(end === '성공' ? '열림' : '오류');
    expect(remote.transport.snapshot).toHaveBeenCalledTimes(1);
    await data.preload({ kind: 'task', id: away.id });
    expect(data.taskView({ kind: 'task', id: away.id }).toArray.map(({ title }) => title)).toEqual(['먼 업무']);
    answer.resolve({ task: { ...task, status: 'done', version: 2 } });
    expect(await saving).toBe('저장됨');
  });

  it('다른 저장이 없으면 저장의 답은 바뀐 행만 넣는다', async () => {
    const data = make(server().transport);
    await data.preload(week);
    const replacedAll = vi.fn();
    data.tasks.on('truncate', replacedAll);
    await data.commands.setTaskStatus({ taskId: task.id, status: 'done' });
    expect(data.tasks.get(task.id)).toMatchObject({ status: 'done', version: 2 });
    expect(replacedAll).not.toHaveBeenCalled();
  });

  describe('그동안 읽기에 실패한 화면은 (T318)', () => {
    const detail = { kind: 'task', id: away.id } as const;
    const board = { kind: 'project', projectId: project.id } as const;

    async function withFailedScreens() {
      const world = await whileSaving();
      const { data, remote, answer, saving } = world;
      const read = remote.transport.snapshot;
      let down = true;
      const snapshot = vi.fn<TaskTransport['snapshot']>(async (scope, signal) => {
        if (down && (scope.kind === 'task' || scope.kind === 'project')) throw new Error('503');
        return read(scope, signal);
      });
      remote.transport.snapshot = snapshot;
      for (const scope of [detail, board]) await expect(data.preload(scope)).rejects.toThrow('503');
      snapshot.mockClear();
      let version = beside.version;
      return {
        ...world,
        asked: () => snapshot.mock.calls.map(([{ kind }]) => kind),
        restore: () => {
          down = false;
        },
        async changeElsewhere() {
          version += 1;
          remote.rows.set(beside.id, { ...toChange({ ...beside, title: `${version}번째`, version }), syncSeq: version });
          await data.pull();
          expect(data.taskView(week).get(beside.id)?.title).toBe(`${version}번째`);
        },
        async finishSaving() {
          answer.resolve({ task: { ...task, status: 'done', version: 2 } });
          expect(await saving).toBe('저장됨');
        },
      };
    }

    it('다른 변경이 와도 되묻지 않는다', async () => {
      const { asked, changeElsewhere, finishSaving } = await withFailedScreens();
      for (let i = 0; i < 3; i++) await changeElsewhere();
      await finishSaving();
      expect(asked()).toEqual([]);
    });

    it('커서가 만료돼 다시 맞춰도 되묻지 않는다', async () => {
      const { remote, asked, changeElsewhere, finishSaving } = await withFailedScreens();
      vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
      await changeElsewhere();
      await finishSaving();
      expect(asked()).toEqual(['projects', 'range']);
    });

    it('다시 열 때마다 새로 읽고, 서버가 살아나면 열린다', async () => {
      const { data, asked, restore, changeElsewhere, finishSaving } = await withFailedScreens();
      await changeElsewhere();
      await expect(data.preload(detail)).rejects.toThrow('503');
      await changeElsewhere();
      expect(asked()).toEqual(['task']);

      restore();
      await data.preload(detail);
      await changeElsewhere();
      expect(asked()).toEqual(['task', 'task']);
      expect(data.taskView(detail).toArray.map(({ title }) => title)).toEqual(['먼 업무']);
      await finishSaving();
    });
  });
});

describe('프로젝트는 받는 중인 범위에 실려 온다 (T310)', () => {
  const board = { kind: 'project', projectId: 'p1' } as const satisfies TaskScope;
  const never = () => new Promise<never>(() => {});
  const askedOf = ({ transport }: ReturnType<typeof server>) =>
    vi.mocked(transport.snapshot).mock.calls.map(([scope]) => scope.kind);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('첫 화면은 요청 하나로 범위와 프로젝트를 함께 받는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload(week);
    await flush();
    expect(data.projectView().toArray).toMatchObject([project]);
    expect(askedOf(remote)).toEqual(['range']);
  });

  describe('한 답이 오지 않는 동안에도', () => {
    const stuckOn = (stuck: TaskScope['kind']) => {
      const remote = server();
      const { snapshot } = remote.transport;
      remote.transport.snapshot = vi.fn((scope, signal) => (scope.kind === stuck ? never() : snapshot(scope, signal)));
      return { remote, data: make(remote.transport) };
    };

    it.each([
      { opens: '프로젝트 목록', open: (data: TaskServerCache) => data.preload({ kind: 'projects' }) },
      { opens: '프로젝트 집계', open: (data: TaskServerCache) => data.preloadSummaries() },
      { opens: '만들기', open: (data: TaskServerCache) => data.commands.createTask({ ...task, id: 'new' }) },
    ])('프로젝트만 필요한 것은 범위를 기다리지 않고 바로 묻는다: $opens', async ({ open }) => {
      const { remote, data } = stuckOn('range');
      void data.preload(week).catch(() => {});
      await open(data);
      await open(data);
      expect(askedOf(remote)).toEqual(['range', 'projects']);
      expect(data.projects.has(project.id)).toBe(true);
    });

    it('다른 범위의 답에 실려 온 프로젝트로 열린다', async () => {
      const { remote, data } = stuckOn('range');
      void data.preload(week).catch(() => {});
      await data.preload(board);
      expect(data.projectView().toArray).toMatchObject([project]);
      expect(askedOf(remote)).toEqual(['range', 'project']);
    });

    it('프로젝트를 먼저 물었어도, 늦게 물은 범위가 먼저 오면 그것으로 열린다', async () => {
      const { remote, data } = stuckOn('projects');
      void data.preload({ kind: 'projects' }).catch(() => {});
      await data.preload(week);
      expect(data.projectView().toArray).toMatchObject([project]);
      expect(askedOf(remote)).toEqual(['projects', 'range']);
    });
  });

  describe('기다리던 범위에 실려 오지 않으면 스스로 묻는다', () => {
    it('범위가 실패했을 때', async () => {
      const remote = server();
      vi.mocked(remote.transport.snapshot).mockRejectedValueOnce(new Error('503'));
      const data = make(remote.transport);
      await expect(data.preload(week)).rejects.toThrow('503');
      await vi.waitFor(() => expect(data.projects.status).toBe('ready'));
      expect(data.projects.has(project.id)).toBe(true);
      expect(askedOf(remote)).toEqual(['range', 'projects']);
    });

    it('물은 것도 실패하면 원본도 실패로 두고, 다시 열면 새로 읽는다', async () => {
      const remote = server();
      vi.mocked(remote.transport.snapshot).mockRejectedValueOnce(new Error('503')).mockRejectedValueOnce(new Error('503'));
      const data = make(remote.transport);
      await expect(data.preload(week)).rejects.toThrow('503');
      await vi.waitFor(() => expect(data.projects.status).toBe('error'));
      expect(askedOf(remote)).toEqual(['range', 'projects']);
      await data.preload(week);
      expect(data.projectView().toArray).toMatchObject([project]);
      expect(askedOf(remote)).toEqual(['range', 'projects', 'range']);
    });

    it('받는 중인 다른 범위가 남아 있으면 그 답까지 기다린다', async () => {
      const remote = server();
      const late = deferred<TaskRangeResponse>();
      vi.mocked(remote.transport.snapshot).mockRejectedValueOnce(new Error('503')).mockReturnValueOnce(late.promise);
      const data = make(remote.transport);
      const failing = data.preload(week);
      const opening = data.preload(board);
      await expect(failing).rejects.toThrow('503');
      await flush();
      expect(askedOf(remote)).toEqual(['range', 'project']);
      late.resolve({ tasks: [task], projects: [project], cursor: 1 });
      await opening;
      await flush();
      expect(data.projectView().toArray).toMatchObject([project]);
      expect(askedOf(remote)).toEqual(['range', 'project']);
    });
  });

  it('범위는 받아 두었는데 프로젝트 원본만 정리됐으면 묻는다', async () => {
    vi.useFakeTimers();
    const remote = server();
    const data = make(remote.transport, { gcTime: 100 });
    await data.preload(week);
    const keep = data.taskView(week).subscribeChanges(() => {});
    await vi.advanceTimersByTimeAsync(1_000);
    expect(data.projects.status).toBe('cleaned-up');
    vi.mocked(remote.transport.snapshot).mockClear();
    await data.preload(week);
    expect(askedOf(remote)).toEqual(['projects']);
    expect(data.projectView().toArray).toMatchObject([project]);
    keep.unsubscribe();
  });

  it('정리된 원본이 물은 답은 커서를 만들지 않는다', async () => {
    const remote = server();
    const late = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
    const data = make(remote.transport);
    void data.preload({ kind: 'projects' }).catch(() => {});
    await data.projects.cleanup();
    late.resolve({ tasks: [], projects: [project], cursor: 1 });
    await flush();
    expect(data.dehydrate().cursor).toBeNull();
  });

  it('프로젝트만 먼저 그린 화면은 받는 중인 범위를 기다리지 않고 묻는다', async () => {
    const remote = server();
    vi.mocked(remote.transport.snapshot).mockImplementationOnce(never);
    const data = make(remote.transport);
    data.taskView(week).subscribeChanges(() => {});
    data.projectView().subscribeChanges(() => {});
    await vi.waitFor(() => expect(data.projectView().toArray).toMatchObject([project]));
    expect(askedOf(remote)).toEqual(['range', 'projects']);
  });

  it('다시 연 원본은 열기 전에 물은 답으로 준비되지 않는다', async () => {
    const remote = server();
    const made: Project = { id: 'p2', name: '다른 기기에서 만든 것', color: 'mint' };
    const early = deferred<TaskRangeResponse>();
    const fresh = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot)
      .mockReturnValueOnce(early.promise)
      .mockRejectedValueOnce(new Error('503'))
      .mockReturnValueOnce(fresh.promise);
    const data = make(remote.transport);
    const opening = data.preload(week);
    await expect(data.preload({ kind: 'projects' })).rejects.toThrow('503');
    const listing = data.preload({ kind: 'projects' });
    early.resolve({ tasks: [task], projects: [project], cursor: 1 });
    await flush();
    expect(data.projects.status).toBe('error');
    fresh.resolve({ tasks: [], projects: [project, made], cursor: 2 });
    await Promise.all([opening, listing]);
    expect(data.projects.has(made.id)).toBe(true);
    expect(askedOf(remote)).toEqual(['range', 'projects', 'projects']);
  });

  it('끝난 세션에서는 묻지 않는다', async () => {
    const remote = server();
    vi.mocked(remote.transport.snapshot).mockImplementation(
      (_scope, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    );
    const data = make(remote.transport);
    const opening = data.preload(week);
    opening.catch(() => {});
    await data.dispose();
    await flush();
    expect(askedOf(remote)).toEqual(['range']);
  });

  it('프로젝트를 물은 것이 실패해도, 그사이 범위에 실려 와 열린 원본은 그대로다', async () => {
    const remote = server();
    const late = deferred<TaskRangeResponse>();
    vi.mocked(remote.transport.snapshot).mockReturnValueOnce(late.promise);
    const data = make(remote.transport);
    const listing = data.preload({ kind: 'projects' });
    await data.preload(week);
    late.reject(new Error('503'));
    await listing;
    await flush();
    expect(data.projects.health.error).toBeNull();
    expect(data.projectView().toArray).toMatchObject([project]);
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
});
