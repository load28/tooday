import { describe, expect, it } from 'bun:test';
import {
  authResponseSchema,
  PROJECT_NAME_MAX_LENGTH,
  SYNC_CURSOR_MAX,
  syncChangesResponseSchema,
  TASK_DURATION_MAX_MIN,
  TASK_TITLE_MAX_LENGTH,
  type TaskRangeRequest,
  taskSchema,
  taskSnapshotResponseSchema,
} from '@tooday/shared';
import * as v from 'valibot';
import {
  createProjectResponseSchema,
  postJson,
  SIGNUP_BODY,
  setup,
  setupSql,
  signup,
  type TestApp,
  trpcPath,
  unwrapTrpcData,
} from '#bff/app.fixture';
import type { Logger } from '#bff/platform/logging';
import { recordingLogger } from '#bff/platform/testing';
import { authHeader, createTask, rangePath, signupOther, TASK_INPUT } from '#bff/task.fixture';

describe('입력 상한 (T051 C) — tRPC 경계에서 400으로 거부한다', () => {
  it('제목 200자는 생성되고 201자는 400이다', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const ok = await createTask(app, token, { ...TASK_INPUT, title: 'a'.repeat(TASK_TITLE_MAX_LENGTH) });
    expect(ok.status).toBe(200);
    const tooLong = await createTask(app, token, { ...TASK_INPUT, title: 'a'.repeat(TASK_TITLE_MAX_LENGTH + 1) });
    expect(tooLong.status).toBe(400);
  });

  it('프로젝트 이름 50자는 생성되고 51자는 400이다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const create = (name: string) =>
      app.request(trpcPath('task.createProject'), postJson({ input: { name, color: 'blue' }, headers: authHeader(token) }));

    expect((await create('a'.repeat(PROJECT_NAME_MAX_LENGTH))).status).toBe(200);
    expect((await create('a'.repeat(PROJECT_NAME_MAX_LENGTH + 1))).status).toBe(400);
  });

  it('durationMin 1440은 생성되고 1441은 400이다', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    expect((await createTask(app, token, { ...TASK_INPUT, durationMin: TASK_DURATION_MAX_MIN })).status).toBe(200);
    expect((await createTask(app, token, { ...TASK_INPUT, durationMin: TASK_DURATION_MAX_MIN + 1 })).status).toBe(400);
  });

  it('조회 기간 62일은 200이고 63일·역순은 400이다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const get = (input: TaskRangeRequest) => app.request(rangePath(input), { headers: authHeader(token) });

    expect((await get({ from: '2026-01-01', to: '2026-03-04' })).status).toBe(200);
    expect((await get({ from: '2026-01-01', to: '2026-03-05' })).status).toBe(400);
    expect((await get({ from: '2026-01-02', to: '2026-01-01' })).status).toBe(400);
  });

  it('동기화 커서 MAX_SAFE_INTEGER는 200이고 그 다음 값은 400이다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const get = (cursor: number) =>
      app.request(`${trpcPath('task.changes')}?input=${encodeURIComponent(JSON.stringify({ cursor }))}`, {
        headers: authHeader(token),
      });

    expect((await get(SYNC_CURSOR_MAX)).status).toBe(200);
    expect((await get(SYNC_CURSOR_MAX + 1)).status).toBe(400);
  });
});

const STORES = [
  { store: '메모리 저장소', open: async (logger: Logger) => setup({}, { logger }).app },
  { store: 'PostgreSQL', open: async (logger: Logger) => (await setupSql({}, { logger })).app },
];

async function openSignedIn(open: (logger: Logger) => Promise<TestApp>) {
  const { lines, logger } = recordingLogger();
  const errors = () => lines.filter(({ level }) => level === 'error');
  const app = await open(logger);
  const { token } = await signup(app);
  const query = (procedure: string, input: object) =>
    app.request(`${trpcPath(procedure)}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers: authHeader(token) });
  const mutate = (procedure: string, input: object) =>
    app.request(trpcPath(procedure), postJson({ input, headers: authHeader(token) }));
  return { errors, query, mutate };
}

describe.each(STORES)('요청에 실리는 id (T245) — $store', ({ open }) => {
  const UNKNOWN_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';

  it('형식이 틀리면 모든 자리에서 입력을 싣지 않은 400이고 내부 오류를 남기지 않는다', async () => {
    const { errors, query, mutate } = await openSignedIn(open);
    const id = 'secret-input';
    const responses = {
      'snapshot 태스크': await query('task.snapshot', { kind: 'task', id }),
      'snapshot 프로젝트': await query('task.snapshot', { kind: 'project', projectId: id }),
      byId: await query('task.byId', { id }),
      project: await query('task.project', { projectId: id }),
      'create id': await mutate('task.create', { ...TASK_INPUT, id }),
      'create projectId': await mutate('task.create', { ...TASK_INPUT, projectId: id }),
      'createProject id': await mutate('task.createProject', { id, name: 'p', color: 'blue' }),
      'update id': await mutate('task.update', { id, patch: { status: 'done' } }),
      'update projectId': await mutate('task.update', { id: UNKNOWN_ID, patch: { projectId: id } }),
      delete: await mutate('task.delete', { id }),
    };

    for (const [name, res] of Object.entries(responses)) {
      const body = await res.text();
      expect({ name, status: res.status, echoed: body.includes(id) }).toEqual({ name, status: 400, echoed: false });
      expect(body).toContain('id는 UUID 형식이어야 합니다');
    }
    expect(errors()).toEqual([]);
  });

  it('형식이 맞고 없는 id는 404이고, 스냅샷은 빈 목록이다', async () => {
    const { errors, query, mutate } = await openSignedIn(open);
    const id = UNKNOWN_ID;
    const statuses = {
      byId: (await query('task.byId', { id })).status,
      project: (await query('task.project', { projectId: id })).status,
      create: (await mutate('task.create', { ...TASK_INPUT, projectId: id })).status,
      update: (await mutate('task.update', { id, patch: { status: 'done' } })).status,
      delete: (await mutate('task.delete', { id })).status,
    };
    expect(statuses).toEqual({ byId: 404, project: 404, create: 404, update: 404, delete: 404 });

    const snapshot = await query('task.snapshot', { kind: 'task', id });
    expect(await unwrapTrpcData({ res: snapshot, schema: taskSnapshotResponseSchema })).toMatchObject({
      tasks: [],
      projects: [],
    });
    expect(errors()).toEqual([]);
  });

  it('지운 태스크를 만들었던 생성 요청이 다시 오면 404 TASK_NOT_FOUND다', async () => {
    const { errors, query, mutate } = await openSignedIn(open);
    const input = { ...TASK_INPUT, id: UNKNOWN_ID };
    expect((await mutate('task.create', input)).status).toBe(200);
    expect((await mutate('task.create', input)).status).toBe(200);
    expect((await mutate('task.delete', { id: UNKNOWN_ID })).status).toBe(200);
    const again = await mutate('task.create', input);
    expect(again.status).toBe(404);
    expect(await again.json()).toMatchObject({ error: { data: { appCode: 'TASK_NOT_FOUND' } } });
    const delta = await unwrapTrpcData({ res: await query('task.changes', { cursor: 0 }), schema: syncChangesResponseSchema });
    expect(delta).toMatchObject({ tasks: [{ id: UNKNOWN_ID, deleted: true, version: 2 }], cursor: 2 });
    expect(errors()).toEqual([]);
  });

  it('내 태스크는 다시 지워도 200이고, 남의 태스크는 살아 있든 지워졌든 없는 id와 답이 같다 (T317)', async () => {
    const { lines, logger } = recordingLogger();
    const app = await open(logger);
    const mine = await signup(app);
    const other = await signupOther(app);
    const remove = async (token: string, id: string) => {
      const res = await app.request(trpcPath('task.delete'), postJson({ input: { id }, headers: authHeader(token) }));
      return { status: res.status, body: await res.json() };
    };
    const deleted = { status: 200, body: { result: { data: { id: UNKNOWN_ID } } } };
    const unknown = await remove(other.token, crypto.randomUUID());
    expect(unknown).toMatchObject({ status: 404, body: { error: { data: { appCode: 'TASK_NOT_FOUND' } } } });
    await createTask(app, mine.token, { ...TASK_INPUT, id: UNKNOWN_ID });

    expect(await remove(other.token, UNKNOWN_ID)).toEqual(unknown);
    expect(await remove(mine.token, UNKNOWN_ID)).toEqual(deleted);
    expect(await remove(mine.token, UNKNOWN_ID)).toEqual(deleted);
    expect(await remove(other.token, UNKNOWN_ID)).toEqual(unknown);
    expect(lines.filter(({ level }) => level === 'error')).toEqual([]);
  });

  it('대문자로 만들어도 응답, 델타, 조회의 id가 모두 소문자 하나다', async () => {
    const { query, mutate } = await openSignedIn(open);
    const projectId = UNKNOWN_ID;
    const taskId = 'a0b1c2d3-e4f5-4a6b-8c7d-9e0f1a2b3c4d';

    const { project } = await unwrapTrpcData({
      res: await mutate('task.createProject', { id: projectId.toUpperCase(), name: 'p', color: 'blue' }),
      schema: createProjectResponseSchema,
    });
    const { task } = await unwrapTrpcData({
      res: await mutate('task.create', {
        ...TASK_INPUT,
        id: taskId.toUpperCase(),
        projectId: projectId.toUpperCase(),
      }),
      schema: v.object({ task: taskSchema }),
    });
    expect(project.id).toBe(projectId);
    expect(task).toMatchObject({ id: taskId, projectId });

    const delta = await unwrapTrpcData({
      res: await query('task.changes', { cursor: 0 }),
      schema: syncChangesResponseSchema,
    });
    expect(delta.projects.map(({ id }) => id)).toEqual([projectId]);
    expect(delta.tasks.map(({ id }) => id)).toEqual([taskId]);

    const found = await query('task.byId', { id: taskId.toUpperCase() });
    expect(await unwrapTrpcData({ res: found, schema: v.object({ task: taskSchema }) })).toEqual({ task });
  });
});

describe.each(STORES)('저장하거나 찾는 글자 (T247) — $store', ({ open }) => {
  const errorMessageSchema = v.object({ error: v.object({ message: v.string() }) });
  const createdTaskSchema = v.object({ task: taskSchema });

  it.each([
    { place: '글자 사이', text: 'secret\u0000input' },
    { place: '한 글자뿐', text: '\u0000' },
    { place: '앞뒤 공백 사이', text: ' \u0000 ' },
    { place: '상한을 넘긴 글자 뒤', text: `${'x'.repeat(300)}\u0000` },
  ])('U+0000이 있으면($place) 모든 자리에서 입력을 싣지 않은 400이고 내부 오류를 남기지 않는다', async ({ text }) => {
    const { errors, mutate } = await openSignedIn(open);
    const { task } = await unwrapTrpcData({ res: await mutate('task.create', TASK_INPUT), schema: createdTaskSchema });
    const responses = {
      'task.create title': await mutate('task.create', { ...TASK_INPUT, title: text }),
      'task.update title': await mutate('task.update', { id: task.id, patch: { title: text } }),
      'task.createProject name': await mutate('task.createProject', { name: text, color: 'blue' }),
      'auth.signup email': await mutate('auth.signup', { ...SIGNUP_BODY, email: text }),
      'auth.signup name': await mutate('auth.signup', { ...SIGNUP_BODY, email: 'other@tooday.app', name: text }),
      'auth.login email': await mutate('auth.login', { email: text, password: SIGNUP_BODY.password }),
    };

    const echoed = JSON.stringify(text).slice(1, -1);
    const results = [];
    for (const [name, res] of Object.entries(responses)) {
      const body = await res.text();
      const { message } = v.parse(errorMessageSchema, JSON.parse(body)).error;
      results.push({ name, status: res.status, message, echoed: body.includes(echoed) });
    }
    const rejected = { status: 400, message: '저장할 수 없는 글자(U+0000)가 들어 있습니다', echoed: false };
    expect({ results, errors: errors() }).toEqual({
      results: Object.keys(responses).map((name) => ({ name, ...rejected })),
      errors: [],
    });
  });

  it('줄바꿈, 탭, 다른 제어 문자, 이모지, 글자 그대로의 \\u0000은 저장되고 같은 값으로 돌아온다', async () => {
    const { errors, query, mutate } = await openSignedIn(open);
    const text = '줄\n바꿈\t탭 \u0001 😀 \\u0000';

    await mutate('task.createProject', { name: text, color: 'blue' });
    await mutate('task.create', { ...TASK_INPUT, title: text });
    const { task } = await unwrapTrpcData({ res: await mutate('task.create', TASK_INPUT), schema: createdTaskSchema });
    await mutate('task.update', { id: task.id, patch: { title: text } });

    const delta = await unwrapTrpcData({ res: await query('task.changes', { cursor: 0 }), schema: syncChangesResponseSchema });
    expect(delta.projects.map(({ name }) => name)).toEqual([text]);
    expect(delta.tasks.map(({ title }) => title)).toEqual([text, text]);

    const other = { ...SIGNUP_BODY, email: 'other@tooday.app', name: text };
    expect((await mutate('auth.signup', other)).status).toBe(200);
    const login = await mutate('auth.login', { email: other.email, password: other.password });
    expect((await unwrapTrpcData({ res: login, schema: authResponseSchema })).user.name).toBe(text);
    expect((await mutate('auth.login', { email: text, password: other.password })).status).toBe(401);
    expect(errors()).toEqual([]);
  });

  it('비밀번호는 해시로만 저장하므로 U+0000을 받고 그 뒤까지 구분한다', async () => {
    const { errors, mutate } = await openSignedIn(open);
    const email = 'other@tooday.app';
    const login = async (password: string) => (await mutate('auth.login', { email, password })).status;

    expect((await mutate('auth.signup', { ...SIGNUP_BODY, email, password: 'tooday-pass\u0000one' })).status).toBe(200);
    expect(await login('tooday-pass\u0000one')).toBe(200);
    expect(await login('tooday-pass\u0000two')).toBe(401);
    expect(await login('tooday-pass')).toBe(401);
    expect(errors()).toEqual([]);
  });
});
