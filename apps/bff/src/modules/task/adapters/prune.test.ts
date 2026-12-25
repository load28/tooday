import { describe, expect, it } from 'bun:test';
import { IMPLEMENTATIONS, type Stores, TASK_INPUT, USER_A, USER_B } from '#bff/modules/task/adapters/stores.fixture';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

const PROJECT_INPUT = { userId: USER_A, name: '계획', color: 'blue' } as const;
const everyTombstone = () => ({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 });

const CREATE_ROW = {
  tasks: async ({ tasks }: Stores) => (await tasks.create(TASK_INPUT)).id,
  projects: async ({ projects }: Stores) => (await projects.create(PROJECT_INPUT)).project.id,
};

describe.each(IMPLEMENTATIONS)('tombstone 정리 — $name', ({ setup }) => {
  it.each(['tasks', 'projects'] as const)(
    '%s: 기준 시각보다 먼저 지운 것만 오래된 것부터 limit개 지운다 (T366)',
    async (table) => {
      const stores = await setup();
      const { taskSync, pruner, markDeleted } = stores;
      const deletedOn = async (date: string) => {
        const id = await CREATE_ROW[table](stores);
        await markDeleted(table, id, new Date(date));
        return id;
      };
      const newest = await deletedOn('2020-01-03');
      await deletedOn('2020-01-01');
      await deletedOn('2020-01-02');
      const atCutoff = await deletedOn('2020-02-01');
      const live = await CREATE_ROW[table](stores);
      const prune = () => pruner.pruneTombstones({ deletedBefore: new Date('2020-02-01'), limit: 2 });
      const left = async () => (await taskSync.changes({ userId: USER_A, cursor: 0 }))[table].map(({ id }) => id);

      expect(await prune()).toEqual({ tasks: 0, projects: 0, [table]: 2 });
      expect(await left()).toEqual([newest, atCutoff, live]);
      expect(await prune()).toEqual({ tasks: 0, projects: 0, [table]: 1 });
      expect(await left()).toEqual([atCutoff, live]);
    },
  );

  it('끝낸 업무만 가리키는 프로젝트도 남긴다 (T366)', async () => {
    const { projects, tasks, pruner, markDeleted } = await setup();
    const { project } = await projects.create(PROJECT_INPUT);
    const task = await tasks.create({ ...TASK_INPUT, projectId: project.id });
    const done = await tasks.update({ userId: USER_A, id: task.id, patch: { status: 'done' } });
    await markDeleted('projects', project.id);

    expect(await pruner.pruneTombstones(everyTombstone())).toEqual({ tasks: 0, projects: 0 });
    expect(await tasks.findById({ userId: USER_A, id: task.id })).toEqual(done);
  });

  it('지운 것을 하나라도 놓친 커서는, 더 앞서 바뀐 프로젝트를 이어서 정리해도 만료된다 (T366)', async () => {
    const { projects, tasks, taskSync, pruner, markDeleted } = await setup();
    const { project } = await projects.create(PROJECT_INPUT);
    const [first, second] = [await tasks.create(TASK_INPUT), await tasks.create(TASK_INPUT)];
    await tasks.remove({ userId: USER_A, id: first.id });
    const { cursor } = await taskSync.changes({ userId: USER_A, cursor: 0 });
    await tasks.remove({ userId: USER_A, id: second.id });
    await markDeleted('projects', project.id);

    expect(await pruner.pruneTombstones(everyTombstone())).toEqual({ tasks: 2, projects: 1 });
    await expect(taskSync.changes({ userId: USER_A, cursor })).rejects.toMatchObject(
      new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED),
    );
  });

  it('한 사용자의 것을 정리해도 이미 쓰던 다른 사용자의 커서는 만료되지 않는다 (T366)', async () => {
    const { tasks, taskSync, pruner } = await setup();
    await tasks.create({ ...TASK_INPUT, userId: USER_B });
    const { cursor } = await taskSync.changes({ userId: USER_B, cursor: 0 });
    const gone = await tasks.create(TASK_INPUT);
    await tasks.remove({ userId: USER_A, id: gone.id });

    expect(await pruner.pruneTombstones(everyTombstone())).toEqual({ tasks: 1, projects: 0 });
    expect(await taskSync.changes({ userId: USER_B, cursor })).toEqual({ tasks: [], projects: [], cursor, hasMore: false });
  });
});
