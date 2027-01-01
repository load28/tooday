import type { Project, Task, TaskChange, TaskSnapshotResponse } from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import type { TaskServerCache } from '@/entities/task/server-cache';
import { deferred, make, overdue, project, seed, server, task, week } from '@/entities/task/server-cache.fixture';

describe('업무 액션과 서버의 변경', () => {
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
    const snapshot = deferred<TaskSnapshotResponse>();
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
