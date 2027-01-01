import type { Project, ProjectSummary, TaskChange, TaskSnapshotResponse } from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import type { TaskServerCache } from '@/entities/task/server-cache';
import { deferred, make, project, server, task, week } from '@/entities/task/server-cache.fixture';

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
    const late = deferred<TaskSnapshotResponse>();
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
    const late = deferred<TaskSnapshotResponse>();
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
