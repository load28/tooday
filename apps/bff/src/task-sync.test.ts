import { describe, expect, it, jest, spyOn } from 'bun:test';
import { SYNC_EVENTS_PATH, syncChangesResponseSchema, taskSchema } from '@tooday/shared';
import * as v from 'valibot';
import { createProjectResponseSchema, postJson, setup, signup, type TestApp, trpcPath, unwrapTrpcData } from '#bff/app.fixture';
import { authHeader, createProject, createTask, fetchRange, signupOther, TASK_INPUT, updateTask } from '#bff/task.fixture';

describe('델타 동기화', () => {
  async function fetchChanges(app: TestApp, token: string, cursor: number, limit?: number) {
    const res = await app.request(`${trpcPath('task.changes')}?input=${encodeURIComponent(JSON.stringify({ cursor, limit }))}`, {
      headers: authHeader(token),
    });
    return unwrapTrpcData({ res, schema: syncChangesResponseSchema });
  }

  it('쓰기마다 커서가 전진하고, 커서 이후의 변경만 내려온다', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const project = await createProject(app, token); // seq 1
    const createRes = await createTask(app, token, { ...TASK_INPUT, projectId: project.id }); // seq 2
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });

    const { data: range } = await fetchRange(app, token);
    expect(range.cursor).toBe(2);

    // 커서 시점 이후 변경이 없으면 빈 델타
    const empty = await fetchChanges(app, token, range.cursor);
    expect(empty).toEqual({ tasks: [], projects: [], cursor: range.cursor, hasMore: false });

    // 다른 기기의 수정 → 그 변경 하나만 내려온다
    await updateTask(app, token, { id: task.id, patch: { status: 'done' } }); // seq 3
    const delta = await fetchChanges(app, token, range.cursor);
    expect(delta.cursor).toBe(3);
    expect(delta.projects).toEqual([]);
    expect(delta.tasks).toEqual([{ ...task, status: 'done', version: 2, syncSeq: 3, deleted: false }]);

    // 처음(커서 0)부터 당기면 전부 내려온다 — 새 기기 시나리오
    const full = await fetchChanges(app, token, 0);
    expect(full.tasks).toHaveLength(1);
    expect(full.projects).toEqual([{ ...project, syncSeq: 1, deleted: false }]);
  });

  it('프로젝트 생성 응답은 그 프로젝트가 델타에 실린 seq를 주고 재시도도 같은 seq를 준다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const id = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';
    const create = async () => {
      const res = await app.request(
        trpcPath('task.createProject'),
        postJson({ input: { id, name: 'TooDay 앱', color: 'blue' }, headers: authHeader(token) }),
      );
      return unwrapTrpcData({ res, schema: createProjectResponseSchema });
    };

    await createTask(app, token, TASK_INPUT);
    const created = await create();
    await createTask(app, token, TASK_INPUT);
    expect(created).toEqual({ project: { id, name: 'TooDay 앱', color: 'blue' }, syncSeq: 2 });
    expect(await create()).toEqual(created);
    expect((await fetchChanges(app, token, 0)).projects).toEqual([
      { id, name: 'TooDay 앱', color: 'blue', syncSeq: 2, deleted: false },
    ]);
  });

  it('limit을 주면 그만큼만 내려오고 이어받을 커서와 hasMore를 준다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);
    await createTask(app, token, TASK_INPUT);

    const first = await fetchChanges(app, token, 0, 1);
    expect(first).toEqual({ tasks: [], projects: [{ ...project, syncSeq: 1, deleted: false }], cursor: 1, hasMore: true });

    const rest = await fetchChanges(app, token, first.cursor, 1);
    expect(rest.tasks).toHaveLength(1);
    expect(rest.projects).toEqual([]);
    expect(rest.cursor).toBe(2);
    expect(rest.hasMore).toBe(false);
  });

  it('유저별로 격리된다 — 남의 변경은 델타에 실리지 않는다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    await createTask(app, token, TASK_INPUT);

    const other = await signupOther(app);
    const delta = await fetchChanges(app, other.token, 0);
    expect(delta).toEqual({ tasks: [], projects: [], cursor: 0, hasMore: false });
  });

  it('SSE 신호 채널 — 인증 필수, 쓰기가 일어나면 구독자에게 신호가 간다', async () => {
    const { app, sync } = setup();
    const unauthorized = await app.request(SYNC_EVENTS_PATH);
    expect(unauthorized.status).toBe(401);

    const { token, user } = await signup(app);
    const res = await app.request(SYNC_EVENTS_PATH, { headers: authHeader(token) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    await res.body?.cancel();

    let signals = 0;
    const unsubscribe = sync.subscribe(user.id, () => {
      signals += 1;
    });
    await createTask(app, token, TASK_INPUT);
    expect(signals).toBe(1);
    unsubscribe();
  });

  it('다시 보낸 삭제도 신호를 보낸다. 앞선 삭제가 신호를 보내기 전에 끊겼을 수 있다 (T317)', async () => {
    const { app, sync } = setup();
    const mine = await signup(app);
    const other = await signupOther(app);
    const id = crypto.randomUUID();
    await createTask(app, mine.token, { ...TASK_INPUT, id });
    const signaled: string[] = [];
    sync.subscribe(mine.user.id, () => signaled.push('mine'));
    sync.subscribe(other.user.id, () => signaled.push('other'));
    const remove = async (token: string) => {
      const res = await app.request(trpcPath('task.delete'), postJson({ input: { id }, headers: authHeader(token) }));
      return res.status;
    };

    expect(await remove(mine.token)).toBe(200);
    expect(await remove(mine.token)).toBe(200);
    expect(await remove(other.token)).toBe(404);
    expect(signaled).toEqual(['mine', 'mine']);
  });

  it('SSE 접속 직후 신호에 연결마다 무작위로 고른 재접속 대기(retry)를 싣는다', async () => {
    const { app } = setup({ sseMaxLifetimeMs: 30 });
    const { token } = await signup(app);
    const random = spyOn(Math, 'random');
    const firstEvent = async (value: number) => {
      random.mockReturnValue(value);
      const res = await app.request(SYNC_EVENTS_PATH, { headers: authHeader(token) });
      return (await res.text()).split('\n\n')[0];
    };
    try {
      expect(await firstEvent(0)).toBe('event: change\ndata: \nretry: 1000');
      expect(await firstEvent(0.1234)).toBe('event: change\ndata: \nretry: 1493');
      expect(await firstEvent(0.9999)).toBe('event: change\ndata: \nretry: 4999');
    } finally {
      random.mockRestore();
    }
  });

  async function pingOrCloseAfterRevision(app: TestApp, token: string, revise: () => unknown) {
    jest.useFakeTimers();
    try {
      const res = await app.request(SYNC_EVENTS_PATH, { headers: authHeader(token) });
      const reader = res.body?.getReader();
      if (!reader) throw new Error('SSE 본문이 없다');
      const decoder = new TextDecoder();
      let text = decoder.decode((await reader.read()).value);
      expect(text).toStartWith('event: change');
      const lifetimeAndPing = 2;
      for (let turn = 0; turn < 100 && jest.getTimerCount() < lifetimeAndPing; turn += 1) await Promise.resolve();
      expect(jest.getTimerCount()).toBe(lifetimeAndPing);
      await revise();
      jest.advanceTimersByTime(25_000);
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        text += decoder.decode(chunk.value, { stream: true });
        if (text.includes('event: ping')) {
          await reader.cancel();
          return 'ping';
        }
      }
      return 'closed';
    } finally {
      jest.useRealTimers();
    }
  }

  it('열린 SSE는 세션이 살아 있으면 핑을 보낸다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    expect(await pingOrCloseAfterRevision(app, token, async () => {})).toBe('ping');
  });

  it('열린 SSE는 핑 차례에 세션을 다시 확인해, 그 세션이 로그아웃했으면 핑 대신 닫는다', async () => {
    const { app } = setup();
    const { token, refreshToken } = await signup(app);
    const logout = () => app.request(trpcPath('auth.logout'), postJson({ input: { refreshToken } }));
    expect(await pingOrCloseAfterRevision(app, token, logout)).toBe('closed');
  });

  it('열린 SSE는 핑 차례에 sessions_valid_after도 다시 확인해, 그보다 먼저 발급된 액세스의 스트림을 닫는다', async () => {
    const { app, users } = setup();
    const { token, user } = await signup(app);
    const cutOff = () =>
      users.setSessionsValidAfter({
        userId: user.id,
        validAfterSeconds: Math.floor(Date.now() / 1000) + 1,
        event: 'auth_logout_all',
        requestId: null,
      });
    expect(await pingOrCloseAfterRevision(app, token, cutOff)).toBe('closed');
  });

  it('SSE 연결마다 최대 수명을 최대 10%까지 무작위로 줄여 닫는다', async () => {
    const { app } = setup({ sseMaxLifetimeMs: 200 });
    const { token } = await signup(app);
    const random = spyOn(Math, 'random');
    const isOpenAfter = async (value: number, elapsedMs: number) => {
      random.mockReturnValue(value);
      const res = await app.request(SYNC_EVENTS_PATH, { headers: authHeader(token) });
      const reader = res.body?.getReader();
      if (!reader) throw new Error('SSE 본문이 없다');
      let isOpen = true;
      const readAll = async () => {
        let chunk = await reader.read();
        while (!chunk.done) chunk = await reader.read();
        isOpen = false;
      };
      const reading = readAll();
      jest.advanceTimersByTime(elapsedMs);
      for (let turn = 0; turn < 100; turn += 1) await Promise.resolve();
      const wasOpen = isOpen;
      await reader.cancel();
      await reading;
      return wasOpen;
    };
    jest.useFakeTimers();
    try {
      expect([await isOpenAfter(0, 199), await isOpenAfter(0, 200)]).toEqual([true, false]);
      expect([await isOpenAfter(0.9999, 180), await isOpenAfter(0.9999, 181)]).toEqual([true, false]);
    } finally {
      jest.useRealTimers();
      random.mockRestore();
    }
  });
});
