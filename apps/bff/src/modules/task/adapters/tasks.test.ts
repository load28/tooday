import { describe, expect, it } from 'bun:test';
import { cursorOf, IMPLEMENTATIONS, type Stores, TASK_INPUT, USER_A, USER_B } from '#bff/modules/task/adapters/stores.fixture';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

describe.each(IMPLEMENTATIONS)('업무 저장소 — $name', ({ setup }) => {
  it('태스크를 범위로 조회한다 — 유저·범위(양 끝 날짜 포함) 필터, 날짜·시작시각 정렬', async () => {
    const { tasks } = await setup();
    const afternoon = await tasks.create(TASK_INPUT);
    const morning = await tasks.create({ ...TASK_INPUT, title: '아침 스트레칭', startAt: '07:30' });
    const nextDay = await tasks.create({ ...TASK_INPUT, title: '컴포넌트 리뷰', date: '2026-07-05' });
    const firstDay = await tasks.create({ ...TASK_INPUT, title: '범위 첫날', date: '2026-07-02' });
    const lastDay = await tasks.create({ ...TASK_INPUT, title: '범위 마지막 날', date: '2026-07-08' });
    await tasks.create({ ...TASK_INPUT, title: '범위 밖', date: '2026-07-20' });
    await tasks.create({ ...TASK_INPUT, userId: USER_B, title: '남의 태스크' });

    const listed = await tasks.listRange({ userId: USER_A, from: '2026-07-02', to: '2026-07-08' });
    expect(listed).toEqual([firstDay, morning, afternoon, nextDay, lastDay]);
  });

  it('findById는 소유자의 살아있는 태스크만 돌려준다', async () => {
    const { tasks } = await setup();
    const task = await tasks.create(TASK_INPUT);

    expect(await tasks.findById({ userId: USER_A, id: task.id })).toEqual(task);
    expect(await tasks.findById({ userId: USER_B, id: task.id })).toBeNull();
    expect(await tasks.findById({ userId: USER_A, id: crypto.randomUUID() })).toBeNull();

    await tasks.remove({ userId: USER_A, id: task.id });
    expect(await tasks.findById({ userId: USER_A, id: task.id })).toBeNull();
  });

  it('listByProject는 그 프로젝트의 살아있는 태스크만 날짜·시각 순으로 돌려준다', async () => {
    const { tasks, projects } = await setup();
    const { project } = await projects.create({ userId: USER_A, name: 'TooDay 앱', color: 'blue' });
    const { project: other } = await projects.create({ userId: USER_A, name: '일상', color: 'mint' });

    const afternoon = await tasks.create({ ...TASK_INPUT, projectId: project.id });
    const morning = await tasks.create({ ...TASK_INPUT, projectId: project.id, title: '아침', startAt: '07:30' });
    await tasks.create({ ...TASK_INPUT, projectId: other.id, title: '다른 프로젝트' });
    await tasks.create({ ...TASK_INPUT, projectId: null, title: '프로젝트 없음' });
    const removed = await tasks.create({ ...TASK_INPUT, projectId: project.id, title: '삭제될 것' });
    await tasks.remove({ userId: USER_A, id: removed.id });

    expect(await tasks.listByProject({ userId: USER_A, projectId: project.id })).toEqual([morning, afternoon]);
    expect(await tasks.listByProject({ userId: USER_B, projectId: project.id })).toEqual([]);
  });

  it('countsByProject는 프로젝트별 완료/전체를 세고 프로젝트 없는·삭제된 태스크는 뺀다', async () => {
    const { tasks, projects } = await setup();
    const { project } = await projects.create({ userId: USER_A, name: 'TooDay 앱', color: 'blue' });

    const done = await tasks.create({ ...TASK_INPUT, projectId: project.id, title: '완료할 것' });
    await tasks.update({ userId: USER_A, id: done.id, patch: { status: 'done' } });
    await tasks.create({ ...TASK_INPUT, projectId: project.id, title: '남은 것' });
    await tasks.create({ ...TASK_INPUT, projectId: null, title: '프로젝트 없음' });
    const removed = await tasks.create({ ...TASK_INPUT, projectId: project.id, title: '삭제될 것' });
    await tasks.remove({ userId: USER_A, id: removed.id });

    expect(await tasks.countsByProject(USER_A)).toEqual([{ projectId: project.id, total: 2, done: 1 }]);
    expect(await tasks.countsByProject(USER_B)).toEqual([]);
  });

  it('remove는 소프트 삭제로 tombstone을 델타에 싣고, 다시 지워도 성공하며 tombstone을 바꾸지 않는다 (T317)', async () => {
    const { tasks, taskSync } = await setup();
    const task = await tasks.create(TASK_INPUT); // seq 1
    const remove = () => tasks.remove({ userId: USER_A, id: task.id });

    await expect(tasks.remove({ userId: USER_B, id: task.id })).rejects.toMatchObject({ code: 'TASK_NOT_FOUND' });
    await Promise.all([remove(), remove(), remove()]); // seq 2
    await remove();
    expect(await cursorOf(taskSync, USER_A)).toBe(2);
    for (const missing of [
      { userId: USER_B, id: task.id },
      { userId: USER_B, id: crypto.randomUUID() },
      { userId: USER_A, id: crypto.randomUUID() },
    ]) {
      await expect(tasks.remove(missing)).rejects.toMatchObject({ code: 'TASK_NOT_FOUND' });
    }

    expect(await tasks.listRange({ userId: USER_A, from: '2026-07-01', to: '2026-07-31' })).toEqual([]);
    expect(await taskSync.changes({ userId: USER_A, cursor: 1 })).toEqual({
      tasks: [{ ...task, version: task.version + 1, syncSeq: 2, deleted: true }],
      projects: [],
      cursor: 2,
      hasMore: false,
    });
  });

  it('remove는 그사이 고친 태스크도 지우고, 다시 지워도 정리가 늦춰지지 않으며, 정리한 뒤에는 TASK_NOT_FOUND다 (T317)', async () => {
    const { tasks, taskSync, pruner } = await setup();
    const task = await tasks.create(TASK_INPUT);
    await tasks.update({ userId: USER_A, id: task.id, patch: { title: '다른 기기가 고친 제목', date: '2026-07-05' } });
    await tasks.remove({ userId: USER_A, id: task.id }); // seq 3
    expect(await tasks.findById({ userId: USER_A, id: task.id })).toBeNull();
    await Bun.sleep(5);
    const afterFirstRemoval = new Date();
    await tasks.remove({ userId: USER_A, id: task.id });

    expect(await pruner.pruneTombstones({ deletedBefore: afterFirstRemoval, limit: 100 })).toEqual({ tasks: 1, projects: 0 });
    await expect(tasks.remove({ userId: USER_A, id: task.id })).rejects.toMatchObject({ code: 'TASK_NOT_FOUND' });
    expect(await cursorOf(taskSync, USER_A)).toBe(3);
  });

  describe('업무는 자기 사람의 프로젝트만 가리킨다 (T337)', () => {
    const UNKNOWN_PROJECT = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';
    const UNKNOWN_TASK = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7c';

    it('남의 프로젝트나 없는 프로젝트를 가리키는 만들기와 고치기는 거절하고 아무것도 남기지 않는다', async () => {
      const { tasks, projects, taskSync } = await setup();
      const { project: others } = await projects.create({ userId: USER_B, name: '남의 것', color: 'gray' });
      const { id } = await tasks.create(TASK_INPUT);
      const before = await taskSync.changes({ userId: USER_A, cursor: 0 });

      for (const projectId of [others.id, UNKNOWN_PROJECT]) {
        const violation = 'violates foreign key constraint';
        await expect(tasks.create({ ...TASK_INPUT, projectId })).rejects.toThrow(violation);
        await expect(tasks.update({ userId: USER_A, id, patch: { title: '함께 고침', projectId } })).rejects.toThrow(violation);
      }
      expect(await taskSync.changes({ userId: USER_A, cursor: 0 })).toEqual(before);
    });

    it('자기 프로젝트로 옮기고 뗄 수 있다', async () => {
      const { tasks, projects } = await setup();
      const { project: first } = await projects.create({ userId: USER_A, name: '처음', color: 'blue' });
      const { project: second } = await projects.create({ userId: USER_A, name: '다음', color: 'mint' });
      const { id } = await tasks.create({ ...TASK_INPUT, projectId: first.id });
      const move = async (projectId: string | null) =>
        (await tasks.update({ userId: USER_A, id, patch: { projectId } })).projectId;

      expect(await move(second.id)).toBe(second.id);
      expect(await move(null)).toBeNull();
    });

    it('같은 id의 재시도는 입력이 가리키는 프로젝트를 보지 않고 지금의 업무를 돌려준다', async () => {
      const { tasks, projects } = await setup();
      const { project: others } = await projects.create({ userId: USER_B, name: '남의 것', color: 'gray' });
      const task = await tasks.create(TASK_INPUT);
      expect(await tasks.create({ ...TASK_INPUT, id: task.id, projectId: others.id })).toEqual(task);
    });

    it('지운 표시가 있는 자기 프로젝트는 저장소가 거절하지 않는다', async () => {
      const { tasks, projects, markProjectDeleted } = await setup();
      const { project } = await projects.create({ userId: USER_A, name: '지운 것', color: 'blue' });
      await markProjectDeleted(project.id);
      expect(await projects.findById({ userId: USER_A, id: project.id })).toBeNull();

      expect(await tasks.create({ ...TASK_INPUT, projectId: project.id })).toMatchObject({ projectId: project.id });
      const { id } = await tasks.create(TASK_INPUT);
      expect(await tasks.update({ userId: USER_A, id, patch: { projectId: project.id } })).toMatchObject({
        projectId: project.id,
      });
    });

    it('쿼터가 찬 만들기와 없는 업무의 고치기는 프로젝트를 보기 전에 각자의 오류로 거절한다', async () => {
      const { tasks, projects } = await setup({ ...DEFAULT_USER_QUOTAS, tasksPerUser: 1 });
      const { project: others } = await projects.create({ userId: USER_B, name: '남의 것', color: 'gray' });
      await tasks.create(TASK_INPUT);

      await expect(tasks.create({ ...TASK_INPUT, projectId: others.id })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED),
      );
      await expect(tasks.update({ userId: USER_A, id: UNKNOWN_TASK, patch: { projectId: others.id } })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND),
      );
    });
  });

  it('update는 patch의 필드만 적용하고 version을 올린다', async () => {
    const { tasks } = await setup();
    const task = await tasks.create(TASK_INPUT);
    expect(task.version).toBe(1);

    const afterStatus = await tasks.update({ userId: USER_A, id: task.id, patch: { status: 'done' } });
    expect(afterStatus).toEqual({ ...task, status: 'done', version: 2 });

    // 제목만 고쳐도 방금의 status 변경이 보존된다 — 행 전체 덮어쓰기가 아니라는 증거
    const afterTitle = await tasks.update({ userId: USER_A, id: task.id, patch: { title: '수정된 제목' } });
    expect(afterTitle).toEqual({ ...task, status: 'done', title: '수정된 제목', version: 3 });
  });

  it('update는 patch의 모든 필드를 한 번에 적용한다', async () => {
    const { tasks, projects } = await setup();
    const { project } = await projects.create({ userId: USER_A, name: '계획', color: 'blue' });
    const task = await tasks.create(TASK_INPUT);
    const patch = {
      title: '모든 필드 수정',
      projectId: project.id,
      date: '2026-07-05',
      startAt: '09:00',
      durationMin: 45,
      status: 'doing',
    } as const;

    const updated = await tasks.update({ userId: USER_A, id: task.id, patch });
    expect(updated).toEqual({ ...task, ...patch, version: 2 });
  });

  it('소유자가 아니거나 없는 태스크의 update는 TASK_NOT_FOUND다', async () => {
    const { tasks } = await setup();
    const task = await tasks.create(TASK_INPUT);

    await expect(tasks.update({ userId: USER_B, id: task.id, patch: { status: 'done' } })).rejects.toMatchObject({
      code: 'TASK_NOT_FOUND',
    });
    await expect(tasks.update({ userId: USER_A, id: crypto.randomUUID(), patch: { status: 'done' } })).rejects.toMatchObject({
      code: 'TASK_NOT_FOUND',
    });
  });

  it('삭제된 태스크의 update는 TASK_NOT_FOUND다', async () => {
    const { tasks } = await setup();
    const task = await tasks.create(TASK_INPUT);
    await tasks.remove({ userId: USER_A, id: task.id });

    await expect(tasks.update({ userId: USER_A, id: task.id, patch: { status: 'done' } })).rejects.toMatchObject({
      code: 'TASK_NOT_FOUND',
    });
  });

  describe('인사이트 조회 (T050)', () => {
    async function seed(stores: Stores) {
      const make = (title: string, date: string, startAt = '09:00', userId: string = USER_A) =>
        stores.tasks.create({ ...TASK_INPUT, userId, title, date, startAt });
      const beforeWindow = await make('창 이전', '2026-06-30');
      const first = await make('창 시작', '2026-07-01', '10:00');
      const firstEarly = await make('창 시작 이른', '2026-07-01', '08:00');
      const doneInWindow = await make('창 안 완료', '2026-07-03');
      const deleted = await make('삭제됨', '2026-07-03');
      const last = await make('창 끝', '2026-07-05');
      const afterWindow = await make('오늘', '2026-07-06');
      const otherUser = await make('남의 것', '2026-07-02', '09:00', USER_B);
      await stores.tasks.update({ userId: USER_A, id: doneInWindow.id, patch: { status: 'done' } });
      await stores.tasks.remove({ userId: USER_A, id: deleted.id });
      return { beforeWindow, first, firstEarly, doneInWindow, deleted, last, afterWindow, otherUser };
    }

    it('listRange는 [from, to] 경계를 포함하고 삭제·타 유저를 제외하며 상태 무관, 날짜·시작시각 순이다', async () => {
      const stores = await setup();
      await seed(stores);

      const tasks = await stores.tasks.listRange({ userId: USER_A, from: '2026-07-01', to: '2026-07-05' });
      expect(tasks.map((task) => task.title)).toEqual(['창 시작 이른', '창 시작', '창 안 완료', '창 끝']);
      expect(tasks.find((task) => task.title === '창 안 완료')?.status).toBe('done');

      expect(await stores.tasks.listRange({ userId: USER_B, from: '2026-07-01', to: '2026-07-05' })).toHaveLength(1);
    });

    it('listOverdue는 before 미만·미완료만 date·시작시각 오름차순으로 limit개, count는 limit 무관 전체 개수다', async () => {
      const stores = await setup();
      await seed(stores);
      const input = { userId: USER_A, before: '2026-07-06' };

      const all = await stores.tasks.listOverdue({ ...input, limit: 20 });
      // 완료·삭제·오늘(before 당일)·타 유저 제외
      expect(all.tasks.map((task) => task.title)).toEqual(['창 이전', '창 시작 이른', '창 시작', '창 끝']);
      expect(all.count).toBe(4);

      const limited = await stores.tasks.listOverdue({ ...input, limit: 2 });
      expect(limited.tasks.map((task) => task.title)).toEqual(['창 이전', '창 시작 이른']);
      expect(limited.count).toBe(4);

      expect((await stores.tasks.listOverdue({ userId: USER_B, before: '2026-07-06', limit: 20 })).count).toBe(1);
      expect(await stores.tasks.listOverdue({ userId: USER_A, before: '2026-06-30', limit: 20 })).toEqual({
        tasks: [],
        count: 0,
      });
    });

    it('doing 상태도 밀린 일에 포함된다', async () => {
      const stores = await setup();
      const task = await stores.tasks.create({ ...TASK_INPUT, date: '2026-07-01' });
      await stores.tasks.update({ userId: USER_A, id: task.id, patch: { status: 'doing' } });
      expect((await stores.tasks.listOverdue({ userId: USER_A, before: '2026-07-02', limit: 20 })).count).toBe(1);
    });

    it('listOverdue는 날짜·시작시각이 같으면 id 오름차순이다', async () => {
      const stores = await setup();
      const larger = await stores.tasks.create({
        ...TASK_INPUT,
        id: '00000000-0000-4000-8000-000000000002',
        date: '2026-07-01',
      });
      const smaller = await stores.tasks.create({
        ...TASK_INPUT,
        id: '00000000-0000-4000-8000-000000000001',
        date: '2026-07-01',
      });
      const { tasks } = await stores.tasks.listOverdue({ userId: USER_A, before: '2026-07-02', limit: 20 });
      expect(tasks.map((task) => task.id)).toEqual([smaller.id, larger.id]);
    });
  });
});
