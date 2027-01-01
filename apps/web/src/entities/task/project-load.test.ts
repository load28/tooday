import type { Project, TaskScope, TaskSnapshotResponse } from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import type { TaskServerCache } from '@/entities/task/server-cache';
import { deferred, make, project, server, task, week } from '@/entities/task/server-cache.fixture';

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
      const late = deferred<TaskSnapshotResponse>();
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
    const late = deferred<TaskSnapshotResponse>();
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
    const early = deferred<TaskSnapshotResponse>();
    const fresh = deferred<TaskSnapshotResponse>();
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
    const late = deferred<TaskSnapshotResponse>();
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
