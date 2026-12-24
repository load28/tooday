import { describe, expect, it } from 'bun:test';
import { taskSchema } from '@tooday/shared';
import * as v from 'valibot';
import { postJson, setup, signup, trpcPath, unwrapTrpcData } from '#bff/app.fixture';
import {
  authHeader,
  createProject,
  createTask,
  fetchRange,
  rangePath,
  signupOther,
  TASK_INPUT,
  updateTask,
} from '#bff/task.fixture';
import { PRIVATE_CACHE_CONTROL } from '#bff/trpc/cache';

describe('task — 메인(오늘) 화면 데이터', () => {
  it('인증 없이는 401을 반환한다', async () => {
    const { app } = setup();
    const res = await app.request(rangePath());
    expect(res.status).toBe(401);
  });

  it('새 유저의 범위 조회는 빈 목록이다 (프라이빗, no-store)', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const { res, data } = await fetchRange(app, token);
    expect(res.status).toBe(200);
    expect(data).toEqual({ tasks: [], projects: [], cursor: 0 });
    expect(res.headers.get('cache-control')).toBe(PRIVATE_CACHE_CONTROL);
  });

  it('프로젝트·태스크를 만들면 범위 조회에 함께 내려온다 — 범위 밖은 제외, 날짜·시작시각 정렬', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    await createTask(app, token, { ...TASK_INPUT, title: '오후 작업', projectId: project.id, startAt: '13:30' });
    await createTask(app, token, { ...TASK_INPUT, title: '아침 작업', projectId: project.id, startAt: '07:30' });
    await createTask(app, token, { ...TASK_INPUT, title: '전날 작업', date: '2026-07-03' });
    await createTask(app, token, { ...TASK_INPUT, title: '범위 밖 작업', date: '2026-07-20' });

    const { data } = await fetchRange(app, token);
    expect(data.projects).toEqual([project]);
    expect(data.tasks.map((task) => task.title)).toEqual(['전날 작업', '아침 작업', '오후 작업']);
    expect(data.tasks.every((task) => task.status === 'todo')).toBe(true);
  });

  it('update가 patch의 필드만 적용한다 — 다른 필드의 의도끼리는 충돌하지 않는다 (필드 단위 LWW)', async () => {
    const { app } = setup();
    const { token } = await signup(app);

    const createRes = await createTask(app, token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });
    expect(task.version).toBe(1);

    // 기기 A: 상태만 / 기기 B: 제목만 — 서로 덮지 않고 둘 다 반영된다
    const statusRes = await updateTask(app, token, { id: task.id, patch: { status: 'done' } });
    const { task: afterStatus } = await unwrapTrpcData({ res: statusRes, schema: v.object({ task: taskSchema }) });
    expect(afterStatus).toEqual({ ...task, status: 'done', version: 2 });

    const titleRes = await updateTask(app, token, { id: task.id, patch: { title: '디자인 토큰 정리 v2' } });
    const { task: afterTitle } = await unwrapTrpcData({ res: titleRes, schema: v.object({ task: taskSchema }) });
    expect(afterTitle).toEqual({ ...task, status: 'done', title: '디자인 토큰 정리 v2', version: 3 });

    const { data } = await fetchRange(app, token);
    expect(data.tasks).toEqual([afterTitle]);
  });

  it('같은 필드의 경합은 나중 의도가 이긴다 — 409 없음', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const createRes = await createTask(app, token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });

    const first = await updateTask(app, token, { id: task.id, patch: { status: 'done' } });
    expect(first.status).toBe(200);
    const second = await updateTask(app, token, { id: task.id, patch: { status: 'todo' } });
    expect(second.status).toBe(200);

    const { data } = await fetchRange(app, token);
    expect(data.tasks[0]?.status).toBe('todo');
  });

  it('빈 patch는 400을 반환한다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const createRes = await createTask(app, token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });

    const res = await updateTask(app, token, { id: task.id, patch: {} });
    expect(res.status).toBe(400);
  });

  it('다른 유저의 데이터는 보이지 않고, 수정은 404를 반환한다', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const createRes = await createTask(app, token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });

    const other = await signupOther(app);
    const { data } = await fetchRange(app, other.token);
    expect(data).toEqual({ tasks: [], projects: [], cursor: 0 });

    const res = await updateTask(app, other.token, { id: task.id, patch: { status: 'done' } });
    expect(res.status).toBe(404);
  });

  it('다른 유저의 프로젝트로는 태스크를 만들 수 없다 (404)', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    const other = await signupOther(app);
    const res = await createTask(app, other.token, { ...TASK_INPUT, projectId: project.id });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { data: { appCode: 'PROJECT_NOT_FOUND' } } });
  });

  it('다른 유저의 프로젝트로는 태스크를 옮길 수 없다 (404)', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    const other = await signupOther(app);
    const createRes = await createTask(app, other.token, TASK_INPUT);
    const { task } = await unwrapTrpcData({ res: createRes, schema: v.object({ task: taskSchema }) });
    const res = await updateTask(app, other.token, { id: task.id, patch: { projectId: project.id } });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { data: { appCode: 'PROJECT_NOT_FOUND' } } });
  });

  it('다른 유저의 프로젝트 상세는 조회할 수 없다 (404)', async () => {
    const { app } = setup();
    const { token } = await signup(app);
    const project = await createProject(app, token);

    const other = await signupOther(app);
    const res = await app.request(
      `${trpcPath('task.project')}?input=${encodeURIComponent(JSON.stringify({ projectId: project.id }))}`,
      { headers: authHeader(other.token) },
    );
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { data: { appCode: 'PROJECT_NOT_FOUND' } } });
  });

  describe('사용자별 쿼터 (T051 C) — 초과 생성은 422 QUOTA_EXCEEDED', () => {
    it('태스크: 쿼터까지는 생성되고 그다음은 422, 삭제하면 다시 생성된다', async () => {
      const { app } = setup({ quotas: { tasksPerUser: 3, projectsPerUser: 200 } });
      const { token } = await signup(app);

      const created = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await createTask(app, token, TASK_INPUT);
        expect(res.status).toBe(200);
        created.push((await unwrapTrpcData({ res, schema: v.object({ task: taskSchema }) })).task);
      }
      const over = await createTask(app, token, TASK_INPUT);
      expect(over.status).toBe(422);
      expect(await over.json()).toMatchObject({ error: { data: { code: 'UNPROCESSABLE_CONTENT', httpStatus: 422 } } });

      const removed = await app.request(
        trpcPath('task.delete'),
        postJson({ input: { id: created[0]?.id }, headers: authHeader(token) }),
      );
      expect(removed.status).toBe(200);
      expect((await createTask(app, token, TASK_INPUT)).status).toBe(200);
    });

    it('프로젝트: 쿼터까지는 생성되고 그다음은 422', async () => {
      const { app } = setup({ quotas: { tasksPerUser: 10_000, projectsPerUser: 2 } });
      const { token } = await signup(app);
      const create = () =>
        app.request(
          trpcPath('task.createProject'),
          postJson({ input: { name: 'p', color: 'blue' }, headers: authHeader(token) }),
        );

      expect((await create()).status).toBe(200);
      expect((await create()).status).toBe(200);
      expect((await create()).status).toBe(422);
    });

    it('쿼터는 사용자별이다 — 다른 사용자는 영향받지 않는다', async () => {
      const { app } = setup({ quotas: { tasksPerUser: 1, projectsPerUser: 200 } });
      const { token } = await signup(app);
      expect((await createTask(app, token, TASK_INPUT)).status).toBe(200);
      expect((await createTask(app, token, TASK_INPUT)).status).toBe(422);

      const other = await signupOther(app);
      expect((await createTask(app, other.token, TASK_INPUT)).status).toBe(200);
    });
  });
});
