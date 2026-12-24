import { expect, it } from 'bun:test';
import { SqlProjectStore, SqlTaskStore } from '#bff/modules/task/adapters/sql';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { testDatabase } from '#bff/platform/db/testing';

const USER_A = '00000000-0000-7000-8000-00000000000a';
const USER_B = '00000000-0000-7000-8000-00000000000b';
const TASK = { title: '일', date: '2026-07-04', startAt: '09:00', durationMin: 30 };

async function setup() {
  const db = await testDatabase();
  const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
  const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser);
  for (const userId of [USER_A, USER_B]) {
    await db
      .insertInto('users')
      .values({ id: userId, email: `${userId}@tooday.app`, name: userId, password_hash: 'x' })
      .execute();
    for (const name of ['지울 것', '남길 것']) {
      const { project } = await projects.create({ userId, name, color: 'blue' });
      await tasks.create({ ...TASK, userId, projectId: project.id });
      const removed = await tasks.create({ ...TASK, userId, projectId: project.id });
      await tasks.remove({ userId, id: removed.id });
    }
    await tasks.create({ ...TASK, userId, projectId: null });
  }
  const rows = (table: 'tasks' | 'projects') => db.selectFrom(table).selectAll().orderBy('id').execute();
  return { db, rows };
}

it('프로젝트 행을 지우면 그것을 가리키던 업무는 project_id만 비고, 지운 표시가 있는 업무도 같다 (T337)', async () => {
  const { db, rows } = await setup();
  const tasksBefore = await rows('tasks');
  const { id } = await db
    .deleteFrom('projects')
    .where('user_id', '=', USER_A)
    .where('name', '=', '지울 것')
    .returning('id')
    .executeTakeFirstOrThrow();

  expect(tasksBefore.filter((task) => task.project_id === id)).toHaveLength(2);
  expect(await rows('tasks')).toEqual(tasksBefore.map((task) => (task.project_id === id ? { ...task, project_id: null } : task)));
});

it('계정을 지우면 그 사람의 업무와 프로젝트만 함께 지워진다 (T337)', async () => {
  const { db, rows } = await setup();
  const [tasksBefore, projectsBefore] = [await rows('tasks'), await rows('projects')];
  await db.deleteFrom('users').where('id', '=', USER_A).execute();

  expect(await rows('tasks')).toEqual(tasksBefore.filter((task) => task.user_id === USER_B));
  expect(await rows('projects')).toEqual(projectsBefore.filter((project) => project.user_id === USER_B));
});
