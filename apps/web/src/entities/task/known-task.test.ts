import type { Task } from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import { SyncCursorExpiredError } from '@/entities/task/ports';
import { deferred, make, project, seed, server, task, week } from '@/entities/task/server-cache.fixture';

const detail = { kind: 'task', id: task.id } as const;
const nextWeek = { ...task, id: 't2', date: '2026-09-23' } satisfies Task;

async function opened(options?: Parameters<typeof make>[1]) {
  const remote = server();
  const data = make(remote.transport, options);
  await data.preload(week);
  vi.mocked(remote.transport.snapshot).mockClear();
  return { remote, data, asked: () => vi.mocked(remote.transport.snapshot).mock.calls.map(([scope]) => scope) };
}

describe('받아 둔 범위에 든 업무 하나를 연다 (T387)', () => {
  it('서버의 답을 기다리지 않고 연다. 서버가 답하지 않아도 열린다', async () => {
    const { remote, data, asked } = await opened({ realtime: true });
    await vi.waitFor(() => expect(remote.transport.changes).toHaveBeenCalledTimes(1));
    vi.mocked(remote.transport.snapshot).mockReturnValue(new Promise(() => {}));
    vi.mocked(remote.transport.changes).mockReturnValue(new Promise(() => {}));
    await data.preload(detail);
    expect(data.taskView(detail).toArray).toMatchObject([task]);
    expect(asked()).toEqual([]);
  });

  it('서버가 그려 보낸 업무도 스냅샷을 묻지 않고 연다', async () => {
    const remote = server();
    const data = make(remote.transport, { initial: seed });
    await data.preload(detail);
    expect(data.taskView(detail).toArray).toMatchObject([task]);
    expect(remote.transport.snapshot).not.toHaveBeenCalled();
  });

  it('열 때 델타를 한 번 당겨, 신호를 놓친 사이의 변경을 바로 맞춘다. 다시 열 때는 당기지 않는다', async () => {
    const { remote, data, asked } = await opened({ realtime: true });
    await vi.waitFor(() => expect(remote.transport.changes).toHaveBeenCalledTimes(1));
    remote.change({ durationMin: 90 });
    await data.preload(detail);
    expect(data.taskView(detail).toArray).toMatchObject([{ durationMin: 30 }]);
    await vi.waitFor(() => expect(data.taskView(detail).toArray).toMatchObject([{ durationMin: 90 }]));
    await data.taskView(detail).cleanup();
    await data.preload(detail);
    expect(remote.transport.changes).toHaveBeenCalledTimes(2);
    expect(asked()).toEqual([]);
  });

  it('열 때 당긴 델타가 실패하면 받아 둔 업무를 그대로 보이고, 동기화 실패를 알린 뒤 다시 당긴다', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(1);
    const { remote, data } = await opened({ realtime: true });
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new Error('503'));
    remote.change({}, true);
    await data.preload(detail);
    await vi.advanceTimersByTimeAsync(0);
    expect(data.taskView(detail).toArray).toMatchObject([task]);
    expect(data.syncError.get()).toBeInstanceOf(Error);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(data.taskView(detail).toArray).toEqual([]);
    expect(data.syncError.get()).toBeNull();
  });

  it('델타가 도는 사이에 업무 여럿을 열어도 이어서 한 번만 더 당긴다', async () => {
    const remote = server();
    const others = ['t2', 't3', 't4'].map((id) => ({ ...task, id }));
    for (const other of others) remote.rows.set(other.id, { ...other, syncSeq: 1, deleted: false });
    const first = deferred<Awaited<ReturnType<typeof remote.transport.changes>>>();
    vi.mocked(remote.transport.changes).mockReturnValueOnce(first.promise);
    const data = make(remote.transport, { realtime: true });
    await data.preload(week);
    for (const { id } of [task, ...others]) await data.preload({ kind: 'task', id });
    expect(remote.transport.changes).toHaveBeenCalledTimes(1);
    first.resolve({ tasks: [], projects: [], cursor: 1, hasMore: false });
    await data.pull();
    expect(remote.transport.changes).toHaveBeenCalledTimes(2);
  });

  it('연 뒤의 변경과 삭제는 다른 범위처럼 델타로 받는다', async () => {
    const { remote, data } = await opened();
    await data.preload(detail);
    remote.change({ title: '다른 기기의 제목', date: '2026-10-01' });
    await data.pull();
    expect(data.taskView(detail).toArray).toMatchObject([{ title: '다른 기기의 제목', date: '2026-10-01' }]);
    remote.change({}, true);
    await data.pull();
    expect(data.taskView(detail).toArray).toEqual([]);
  });

  it('업무를 받아 둔 범위가 버려져도 연 업무는 남는다', async () => {
    vi.useFakeTimers();
    const { data } = await opened({ gcTime: 100 });
    await data.preload(detail);
    const view = data.taskView(detail);
    const watching = view.subscribeChanges(() => {});
    await data.taskView(week).cleanup();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(data.dehydrate().scopes).toEqual([detail]);
    expect(view.toArray).toMatchObject([task]);
    watching.unsubscribe();
  });

  it('받아 둔 적 없는 업무와 지워진 업무는 서버에 묻는다', async () => {
    const { remote, data, asked } = await opened();
    remote.rows.set(nextWeek.id, { ...nextWeek, syncSeq: 1, deleted: false });
    await data.preload({ kind: 'task', id: nextWeek.id });
    expect(data.tasks.get(nextWeek.id)).toMatchObject(nextWeek);
    remote.change({}, true);
    await data.pull();
    await data.preload(detail);
    expect(asked()).toEqual([{ kind: 'task', id: nextWeek.id }, detail]);
  });

  it('원본에 남아 있어도 받아 둔 어느 범위에도 들지 않게 옮겨진 업무는 서버에 묻는다', async () => {
    const { remote, data, asked } = await opened();
    remote.change({ date: '2026-10-01' });
    await data.pull();
    expect(data.tasks.has(task.id)).toBe(true);
    await data.preload(detail);
    expect(asked()).toEqual([detail]);
  });

  it('저장하는 사이 받아 둔 범위가 버려진 업무는, 원본에 남아 있어도 서버에 묻는다', async () => {
    vi.useFakeTimers();
    const { remote, data, asked } = await opened({ gcTime: 100 });
    const answer = deferred<{ task: Task }>();
    vi.mocked(remote.transport.update).mockReturnValueOnce(answer.promise);
    const saving = data.commands.renameTask({ taskId: task.id, title: '저장 중' });
    await data.taskView(week).cleanup();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(data.dehydrate().scopes).toEqual([]);
    expect(data.tasks.has(task.id)).toBe(true);
    await data.preload(detail);
    expect(asked()).toEqual([detail]);
    answer.resolve({ task: { ...task, title: '저장 중', version: 2 } });
    await saving;
  });

  it('범위를 아직 받는 중이면 그 범위에 들 업무라도 서버에 묻는다', async () => {
    const remote = server();
    const data = make(remote.transport);
    await data.preload({ kind: 'projects' });
    const answer = deferred<Awaited<ReturnType<typeof remote.transport.snapshot>>>();
    vi.mocked(remote.transport.snapshot).mockClear().mockReturnValueOnce(answer.promise);
    const loading = data.preload(week);
    const opening = data.preload(detail);
    await opening;
    expect(remote.transport.snapshot).toHaveBeenCalledTimes(2);
    answer.resolve({ tasks: [task], projects: [project], cursor: 1 });
    await loading;
  });

  it('업무가 든 프로젝트와 날짜 범위는 그 업무를 갖고 있어도 서버에 묻는다', async () => {
    const { data, asked } = await opened();
    const board = { kind: 'project', projectId: project.id } as const;
    const day = { kind: 'range', from: task.date, to: task.date } as const;
    await data.preload(board);
    await data.preload(day);
    expect(asked()).toEqual([board, day]);
  });

  it('커서가 만료돼 다시 맞출 때는 묻지 않고 연 업무도 다시 물어, 그사이 옮겨진 업무를 잃지 않는다', async () => {
    const { remote, data, asked } = await opened();
    await data.preload(detail);
    remote.change({ title: '다른 기기의 제목', date: '2026-10-01' });
    vi.mocked(remote.transport.changes).mockRejectedValueOnce(new SyncCursorExpiredError());
    await data.pull();
    expect(asked()).toEqual([{ kind: 'projects' }, week, detail]);
    expect(data.taskView(detail).toArray).toMatchObject([{ title: '다른 기기의 제목', date: '2026-10-01' }]);
  });
});
