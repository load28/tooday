import { inspect } from 'node:util';
import { createLiveQueryCollection } from '@tanstack/react-db';
import type { Project, SyncChangesResponse, Task } from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import { taskQuery } from '@/entities/task/queries';
import { matchesScope } from '@/entities/task/scope';
import { closeSources, deferred, make, project, seed, server, task, week } from '@/entities/task/server-cache.fixture';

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
    await data.preload({ kind: 'project', projectId: project.id });
    expect(remote.transport.snapshot).toHaveBeenCalledTimes(1);
    expect(data.tasks.get(task.id)).toMatchObject(latest.task);
    expect(data.projects.get(project.id)).toMatchObject(latest.project);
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
});
