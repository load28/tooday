import { describe, expect, it } from 'bun:test';
import { cursorOf, IMPLEMENTATIONS, TASK_INPUT, USER_A, USER_B } from '#bff/modules/task/adapters/stores.fixture';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

describe.each(IMPLEMENTATIONS)('만들기 — $name', ({ setup }) => {
  describe('클라이언트 ID 생성 멱등성 (T066)', () => {
    const CLIENT_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';

    it('같은 ID로 다시 만들면 새 행 없이 기존 태스크를 돌려준다', async () => {
      const { tasks } = await setup();
      const first = await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      const again = await tasks.create({ ...TASK_INPUT, id: CLIENT_ID, title: '재시도', date: '2026-07-31' });
      expect(first.id).toBe(CLIENT_ID);
      expect(again).toEqual(first);
      expect(await tasks.listRange({ userId: USER_A, from: '2026-07-01', to: '2026-07-31' })).toHaveLength(1);
    });

    it('동시에 같은 ID로 만들어도 한 행만 생긴다', async () => {
      const { tasks } = await setup();
      const results = await Promise.all([
        tasks.create({ ...TASK_INPUT, id: CLIENT_ID }),
        tasks.create({ ...TASK_INPUT, id: CLIENT_ID }),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(await tasks.listRange({ userId: USER_A, from: '2026-07-01', to: '2026-07-31' })).toHaveLength(1);
    });

    it('다른 사용자의 ID면 거절한다', async () => {
      const { tasks } = await setup();
      await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      await expect(tasks.create({ ...TASK_INPUT, userId: USER_B, id: CLIENT_ID })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND),
      );
    });

    it('다른 사용자의 지워진 태스크 ID면 TASK_NOT_FOUND다', async () => {
      const { tasks } = await setup();
      await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      await tasks.remove({ userId: USER_A, id: CLIENT_ID });
      await expect(tasks.create({ ...TASK_INPUT, userId: USER_B, id: CLIENT_ID })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND),
      );
    });

    it('다른 사용자의 프로젝트 ID면 PROJECT_NOT_FOUND다', async () => {
      const { projects } = await setup();
      await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' });
      await expect(projects.create({ userId: USER_B, id: CLIENT_ID, name: '계획', color: 'blue' })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND),
      );
    });

    it('만든 뒤 고친 태스크의 재시도는 지금의 행을 돌려준다', async () => {
      const { tasks } = await setup();
      await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      const updated = await tasks.update({ userId: USER_A, id: CLIENT_ID, patch: { title: '고친 제목', status: 'done' } });
      expect(await tasks.create({ ...TASK_INPUT, id: CLIENT_ID })).toEqual(updated);
    });

    it('지워진 태스크의 ID로 다시 만들면 TASK_NOT_FOUND이고 아무것도 바꾸지 않는다', async () => {
      const { tasks, taskSync } = await setup();
      await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      await tasks.remove({ userId: USER_A, id: CLIENT_ID });
      const before = await taskSync.changes({ userId: USER_A, cursor: 0 });
      await expect(tasks.create({ ...TASK_INPUT, id: CLIENT_ID })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND),
      );
      expect(await taskSync.changes({ userId: USER_A, cursor: 0 })).toEqual(before);
      expect(before.tasks).toMatchObject([{ id: CLIENT_ID, deleted: true, version: 2 }]);
    });

    it('쿼터가 찼어도 이미 만든 행의 재시도는 그 행을 돌려준다', async () => {
      const { tasks, projects } = await setup({ tasksPerUser: 1, projectsPerUser: 1 });
      const task = await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      const project = await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' });
      expect(await tasks.create({ ...TASK_INPUT, id: CLIENT_ID })).toEqual(task);
      expect(await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' })).toEqual(project);
    });

    it('쿼터가 찬 사용자가 남의 ID로 만들면 QUOTA_EXCEEDED가 아니라 NOT_FOUND다', async () => {
      const { tasks, projects } = await setup({ tasksPerUser: 1, projectsPerUser: 1 });
      for (const { userId, id } of [{ userId: USER_A, id: CLIENT_ID }, { userId: USER_B }]) {
        await tasks.create({ ...TASK_INPUT, userId, id });
        await projects.create({ userId, id, name: '계획', color: 'blue' });
      }
      await expect(tasks.create({ ...TASK_INPUT, userId: USER_B, id: CLIENT_ID })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND),
      );
      await expect(projects.create({ userId: USER_B, id: CLIENT_ID, name: '계획', color: 'blue' })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND),
      );
    });

    it('쿼터가 찬 사용자가 지운 업무나 프로젝트의 ID로 만들면 QUOTA_EXCEEDED가 아니라 NOT_FOUND다 (T366)', async () => {
      const { tasks, projects, markDeleted } = await setup({ tasksPerUser: 1, projectsPerUser: 1 });
      const project = { userId: USER_A, name: '계획', color: 'blue' } as const;
      await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      await tasks.remove({ userId: USER_A, id: CLIENT_ID });
      await tasks.create(TASK_INPUT);
      await projects.create({ ...project, id: CLIENT_ID });
      await markDeleted('projects', CLIENT_ID);
      await projects.create(project);

      await expect(tasks.create({ ...TASK_INPUT, id: CLIENT_ID })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND),
      );
      await expect(projects.create({ ...project, id: CLIENT_ID })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND),
      );
    });

    it('프로젝트도 같은 ID 재시도는 기존 행을 돌려준다', async () => {
      const { projects } = await setup();
      const first = await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' });
      const again = await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' });
      expect(again).toEqual(first);
      expect(await projects.listByUser(USER_A)).toHaveLength(1);
    });

    it('태스크 재시도는 sync 커서를 올리지 않는다', async () => {
      const { tasks, taskSync } = await setup();
      await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
      expect(await cursorOf(taskSync, USER_A)).toBe(1);
    });

    it('프로젝트 생성은 만든 행의 sync seq를 돌려주고 재시도는 다른 쓰기 뒤에도 그 seq를 돌려준다', async () => {
      const { projects, tasks, taskSync } = await setup();
      await tasks.create(TASK_INPUT);
      const created = await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' });
      await tasks.create(TASK_INPUT);
      const again = await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' });
      expect(created).toEqual({ project: { id: CLIENT_ID, name: '계획', color: 'blue' }, syncSeq: 2 });
      expect(again).toEqual(created);
      const { projects: changed } = await taskSync.changes({ userId: USER_A, cursor: 0 });
      expect(changed).toEqual([{ id: CLIENT_ID, name: '계획', color: 'blue', syncSeq: 2, deleted: false }]);
    });

    it('프로젝트 재시도도 sync 커서를 올리지 않는다', async () => {
      const { projects, taskSync } = await setup();
      await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' });
      await projects.create({ userId: USER_A, id: CLIENT_ID, name: '계획', color: 'blue' });
      expect(await cursorOf(taskSync, USER_A)).toBe(1);
    });
  });

  describe('사용자별 쿼터 (T051 C)', () => {
    const isQuotaExceeded = (error: unknown) => error instanceof DomainError && error.code === 'QUOTA_EXCEEDED';

    it('삭제되지 않은 태스크가 쿼터만큼 있으면 생성은 QUOTA_EXCEEDED, 삭제하면 다시 가능하다', async () => {
      const { tasks } = await setup({ tasksPerUser: 2, projectsPerUser: 200 });
      const first = await tasks.create(TASK_INPUT);
      await tasks.create(TASK_INPUT);
      expect(await tasks.create(TASK_INPUT).catch(isQuotaExceeded)).toBe(true);

      await tasks.remove({ userId: USER_A, id: first.id });
      expect((await tasks.create(TASK_INPUT)).title).toBe(TASK_INPUT.title);
      // 다른 사용자는 별도 카운트
      expect((await tasks.create({ ...TASK_INPUT, userId: USER_B })).title).toBe(TASK_INPUT.title);
    });

    it('끝낸 업무도 쿼터에 든다 (T366)', async () => {
      const { tasks } = await setup({ tasksPerUser: 1, projectsPerUser: 1 });
      const task = await tasks.create(TASK_INPUT);
      await tasks.update({ userId: USER_A, id: task.id, patch: { status: 'done' } });
      await expect(tasks.create(TASK_INPUT)).rejects.toMatchObject(new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED));
    });

    it('프로젝트가 쿼터만큼 있으면 생성은 QUOTA_EXCEEDED', async () => {
      const { projects } = await setup({ tasksPerUser: 10_000, projectsPerUser: 2 });
      await projects.create({ userId: USER_A, name: 'a', color: 'blue' });
      await projects.create({ userId: USER_A, name: 'b', color: 'blue' });
      expect(await projects.create({ userId: USER_A, name: 'c', color: 'blue' }).catch(isQuotaExceeded)).toBe(true);
      expect((await projects.create({ userId: USER_B, name: 'c', color: 'blue' })).project.name).toBe('c');
    });

    // PostgreSQL 풀에서는 withUserSyncLock이 검사·삽입을 직렬화하는지 여기서 검증된다.
    it('동시 생성 경합에서도 쿼터를 넘지 않는다', async () => {
      const { tasks } = await setup({ tasksPerUser: 3, projectsPerUser: 200 });
      const results = await Promise.allSettled(Array.from({ length: 8 }, () => tasks.create(TASK_INPUT)));
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3);
      expect(results.filter((result) => result.status === 'rejected' && isQuotaExceeded(result.reason))).toHaveLength(5);
    });
  });
});
