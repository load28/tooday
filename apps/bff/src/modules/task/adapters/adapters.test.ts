import { describe, expect, it } from 'bun:test';
import { type Kysely, sql } from 'kysely';
import {
  InMemoryProjectStore,
  InMemoryTaskDatabase,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
  InMemoryTombstonePruner,
} from '#bff/modules/task/adapters/memory';
import {
  SqlProjectStore,
  SqlTaskReader,
  SqlTaskStore,
  SqlTaskSyncReader,
  SqlTombstonePruner,
} from '#bff/modules/task/adapters/sql';
import type { ProjectStore, TaskStore, TaskSyncReader, TombstonePruner } from '#bff/modules/task/ports';
import { DEFAULT_USER_QUOTAS, type UserQuotas } from '#bff/platform/config/limits';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { currentSyncSeq } from '#bff/platform/db/sync';
import { testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { orderKeyAfter } from '#bff/platform/ordering';
import { rejectionOf } from '#bff/platform/testing';

interface Stores {
  projects: ProjectStore;
  tasks: TaskStore;
  taskSync: TaskSyncReader;
  pruner: TombstonePruner;
  /** SQL 구현은 tasks.user_id FK 때문에 실제 유저 행이 필요하다 */
  seedUser: (id: string) => Promise<void>;
  markProjectDeleted: (id: string) => Promise<void>;
}

interface Implementation {
  name: string;
  make: (quotas?: UserQuotas) => Promise<Stores>;
}

function sqlImplementation(name: string, open: () => ReturnType<typeof testDatabase>): Implementation {
  return {
    name,
    make: async (quotas = DEFAULT_USER_QUOTAS) => {
      const db = await open();
      return {
        projects: new SqlProjectStore(db, quotas.projectsPerUser),
        tasks: new SqlTaskStore(db, quotas.tasksPerUser),
        taskSync: new SqlTaskSyncReader(db),
        pruner: new SqlTombstonePruner(db),
        seedUser: async (id) => {
          await db
            .insertInto('users')
            .values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' })
            .execute();
        },
        markProjectDeleted: async (id) => {
          await db.updateTable('projects').set({ deleted_at: new Date() }).where('id', '=', id).execute();
        },
      };
    },
  };
}

const IMPLEMENTATIONS: Implementation[] = [
  {
    name: 'memory',
    make: async (quotas = DEFAULT_USER_QUOTAS) => {
      const db = new InMemoryTaskDatabase();
      return {
        projects: new InMemoryProjectStore(db, quotas.projectsPerUser),
        tasks: new InMemoryTaskStore(db, quotas.tasksPerUser),
        taskSync: new InMemoryTaskSyncReader(db),
        pruner: new InMemoryTombstonePruner(db),
        seedUser: async () => {},
        markProjectDeleted: async (id) => {
          const project = db.tables.projects.get(id);
          if (project) project.deletedAt = Date.now();
        },
      };
    },
  },
  sqlImplementation('sql(postgres)', testDatabase),
];

const USER_A = '00000000-0000-7000-8000-00000000000a';
const USER_B = '00000000-0000-7000-8000-00000000000b';

const TASK_INPUT = {
  userId: USER_A,
  title: '시간 뷰 프로토타입',
  projectId: null,
  date: '2026-07-04',
  startAt: '13:30',
  durationMin: 120,
} as const;

const cursorOf = async (taskSync: TaskSyncReader, userId: string) => (await taskSync.changes({ userId, cursor: 0 })).cursor;

for (const { name, make } of IMPLEMENTATIONS) {
  describe(`task 스토어 포트 계약 — ${name}`, () => {
    async function setup(quotas?: UserQuotas): Promise<Stores> {
      const stores = await make(quotas);
      await stores.seedUser(USER_A);
      await stores.seedUser(USER_B);
      return stores;
    }

    describe('클라이언트 ID 생성 멱등성 (T066)', () => {
      const CLIENT_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';

      it('같은 ID로 다시 만들면 새 행 없이 기존 태스크를 돌려준다', async () => {
        const { tasks } = await setup();
        const first = await tasks.create({ ...TASK_INPUT, id: CLIENT_ID });
        const again = await tasks.create({ ...TASK_INPUT, id: CLIENT_ID, title: '재시도' });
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

    it('스냅샷 커서 이후의 수정·삭제를 놓치지 않고 사용자별로 격리한다', async () => {
      const { tasks, projects, taskSync } = await setup();
      await projects.create({ userId: USER_A, name: '계획', color: 'blue' });
      const task = await tasks.create(TASK_INPUT);
      const snapshot = await taskSync.range({ userId: USER_A, from: '2026-07-01', to: '2026-07-31' });
      expect(snapshot.tasks).toEqual([task]);
      expect(snapshot.cursor).toBe(2);
      await tasks.update({ userId: USER_A, id: task.id, patch: { title: '수정' } });
      await tasks.remove({ userId: USER_A, id: task.id });
      const delta = await taskSync.changes({ userId: USER_A, cursor: snapshot.cursor });
      expect(delta.tasks).toMatchObject([{ id: task.id, title: '수정', version: 3, deleted: true }]);
      expect(delta.cursor).toBe(4);
      expect(await taskSync.changes({ userId: USER_A, cursor: delta.cursor })).toEqual({
        tasks: [],
        projects: [],
        cursor: 4,
        hasMore: false,
      });
      expect(await taskSync.changes({ userId: USER_B, cursor: 0 })).toEqual({
        tasks: [],
        projects: [],
        cursor: 0,
        hasMore: false,
      });
    });

    describe('델타 페이지', () => {
      it('limit만큼 끊어 받아도 태스크와 프로젝트 변경을 빠짐없이 seq 순으로 받는다', async () => {
        const { tasks, projects, taskSync } = await setup();
        const { project: p1 } = await projects.create({ userId: USER_A, name: '하나', color: 'blue' }); // seq 1
        const t1 = await tasks.create(TASK_INPUT); // seq 2
        const t2 = await tasks.create(TASK_INPUT); // seq 3
        const { project: p2 } = await projects.create({ userId: USER_A, name: '둘', color: 'mint' }); // seq 4
        const t3 = await tasks.create(TASK_INPUT); // seq 5
        await tasks.update({ userId: USER_A, id: t1.id, patch: { title: '고침' } }); // seq 6
        await tasks.remove({ userId: USER_A, id: t2.id }); // seq 7
        const { project: p3 } = await projects.create({ userId: USER_A, name: '셋', color: 'pink' }); // seq 8

        const first = await taskSync.changes({ userId: USER_A, cursor: 0, limit: 2 });
        expect(first).toMatchObject({ tasks: [], projects: [{ id: p1.id }, { id: p2.id }], cursor: 4, hasMore: true });
        const second = await taskSync.changes({ userId: USER_A, cursor: first.cursor, limit: 2 });
        expect(second).toMatchObject({
          tasks: [{ id: t3.id }, { id: t1.id, title: '고침' }],
          projects: [],
          cursor: 6,
          hasMore: true,
        });
        expect(second.tasks).toHaveLength(2);
        const third = await taskSync.changes({ userId: USER_A, cursor: second.cursor, limit: 2 });
        expect(third).toMatchObject({
          tasks: [{ id: t2.id, deleted: true }],
          projects: [{ id: p3.id }],
          cursor: 8,
          hasMore: false,
        });
        expect(third.tasks).toHaveLength(1);
      });

      it('남은 변경을 다 받으면 커서를 마지막 행이 아니라 현재 seq로 옮긴다', async () => {
        const { tasks, taskSync, pruner } = await setup();
        await tasks.create(TASK_INPUT);
        await tasks.create(TASK_INPUT);
        const gone = await tasks.create(TASK_INPUT);
        await tasks.remove({ userId: USER_A, id: gone.id });
        await pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 });
        const page = await taskSync.changes({ userId: USER_A, cursor: 0, limit: 2 });
        expect(page.tasks).toHaveLength(2);
        expect(page).toMatchObject({ cursor: 4, hasMore: false });
        expect(await taskSync.changes({ userId: USER_A, cursor: page.cursor, limit: 2 })).toEqual({
          tasks: [],
          projects: [],
          cursor: 4,
          hasMore: false,
        });
      });

      it('tombstone이 정리된 사용자가 커서 0부터 이어받아도 받은 커서가 만료되지 않는다', async () => {
        const { tasks, taskSync, pruner } = await setup();
        const a = await tasks.create(TASK_INPUT); // seq 1
        const b = await tasks.create(TASK_INPUT); // seq 2
        const gone = await tasks.create(TASK_INPUT); // seq 3
        await tasks.remove({ userId: USER_A, id: gone.id }); // seq 4
        await pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 });
        const c = await tasks.create(TASK_INPUT); // seq 5
        const d = await tasks.create(TASK_INPUT); // seq 6

        const first = await taskSync.changes({ userId: USER_A, cursor: 0, limit: 1 });
        expect(first.tasks.map((task) => task.id)).toEqual([a.id, b.id, c.id]);
        expect(first).toMatchObject({ cursor: 5, hasMore: true });
        const rest = await taskSync.changes({ userId: USER_A, cursor: first.cursor, limit: 1 });
        expect(rest).toMatchObject({ tasks: [{ id: d.id }], cursor: 6, hasMore: false });
      });
    });

    it('컬렉션 범위 스냅샷은 ID·프로젝트·날짜·사용자 경계를 지킨다', async () => {
      const { tasks, projects, taskSync } = await setup();
      const { project } = await projects.create({ userId: USER_A, name: '계획', color: 'mint' });
      const task = await tasks.create({ ...TASK_INPUT, projectId: project.id });
      await tasks.create({ ...TASK_INPUT, title: '프로젝트 밖', date: '2026-08-01' });
      const single = await taskSync.snapshot({ userId: USER_A, scope: { kind: 'task', id: task.id } });
      expect(single).toEqual({ tasks: [task], projects: [project], cursor: 3 });
      const board = await taskSync.snapshot({ userId: USER_A, scope: { kind: 'project', projectId: project.id } });
      expect(board).toEqual(single);
      const labels = await taskSync.snapshot({ userId: USER_A, scope: { kind: 'projects' } });
      expect(labels).toEqual({ tasks: [], projects: [project], cursor: 3 });
      const other = await taskSync.snapshot({ userId: USER_B, scope: { kind: 'task', id: task.id } });
      expect(other).toEqual({ tasks: [], projects: [], cursor: 0 });
    });

    it('프로젝트를 만들고 유저별로 생성 순서(fractional key 순)로 조회한다', async () => {
      const { projects } = await setup();
      const { project: daily } = await projects.create({ userId: USER_A, name: '일상', color: 'mint' });
      const { project: tooday } = await projects.create({ userId: USER_A, name: 'TooDay 앱', color: 'blue' });
      await projects.create({ userId: USER_B, name: '남의 프로젝트', color: 'gray' });

      expect(await projects.listByUser(USER_A)).toEqual([daily, tooday]);
      expect(await projects.findById({ userId: USER_A, id: tooday.id })).toEqual(tooday);
      expect(await projects.findById({ userId: USER_B, id: tooday.id })).toBeNull();
    });

    it('새 프로젝트는 id 순서와 상관없이 그 유저의 마지막 프로젝트 뒤에 붙는다', async () => {
      const { projects } = await setup();
      const { project: first } = await projects.create({
        userId: USER_A,
        id: 'ffffffff-ffff-7fff-bfff-ffffffffffff',
        name: '먼저',
        color: 'mint',
      });
      const { project: second } = await projects.create({
        userId: USER_A,
        id: '00000000-0000-7000-8000-000000000002',
        name: '나중',
        color: 'blue',
      });
      const { project: third } = await projects.create({
        userId: USER_A,
        id: '00000000-0000-7000-8000-000000000001',
        name: '맨 나중',
        color: 'blue',
      });

      expect(await projects.listByUser(USER_A)).toEqual([first, second, third]);
    });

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

    it('바꾼 것이 없는 update·remove는 sync 커서를 올리지 않는다', async () => {
      const { tasks, taskSync } = await setup();
      const task = await tasks.create(TASK_INPUT);
      await tasks.remove({ userId: USER_A, id: task.id });

      await expect(tasks.update({ userId: USER_A, id: task.id, patch: { title: '늦은 수정' } })).rejects.toThrow();
      expect(await cursorOf(taskSync, USER_A)).toBe(2);
      await expect(tasks.remove({ userId: USER_A, id: crypto.randomUUID() })).rejects.toThrow();
      expect(await cursorOf(taskSync, USER_A)).toBe(2);
      await expect(tasks.update({ userId: USER_B, id: task.id, patch: { title: '남의 것' } })).rejects.toThrow();
      expect(await cursorOf(taskSync, USER_B)).toBe(0);
    });

    it('쓰기마다 유저의 sync 커서가 전진하고, 델타는 커서 이후의 변경만 내려준다', async () => {
      const { tasks, projects, taskSync } = await setup();
      const deltaAfter = (cursor: number, userId = USER_A) => taskSync.changes({ userId, cursor });
      expect(await cursorOf(taskSync, USER_A)).toBe(0);

      const { project } = await projects.create({ userId: USER_A, name: 'TooDay 앱', color: 'blue' }); // seq 1
      const task = await tasks.create(TASK_INPUT); // seq 2
      expect(await cursorOf(taskSync, USER_A)).toBe(2);

      await tasks.update({ userId: USER_A, id: task.id, patch: { status: 'done' } }); // seq 3
      const done = { ...task, status: 'done', version: 2, syncSeq: 3, deleted: false } as const;

      expect(await deltaAfter(0)).toEqual({
        tasks: [done],
        projects: [{ ...project, syncSeq: 1, deleted: false }],
        cursor: 3,
        hasMore: false,
      });
      expect(await deltaAfter(1)).toEqual({ tasks: [done], projects: [], cursor: 3, hasMore: false });
      expect(await deltaAfter(2)).toEqual({ tasks: [done], projects: [], cursor: 3, hasMore: false });
      expect(await deltaAfter(3)).toEqual({ tasks: [], projects: [], cursor: 3, hasMore: false });

      // 유저 격리 — B의 커서·델타는 A의 쓰기에 영향받지 않는다
      expect(await deltaAfter(0, USER_B)).toEqual({ tasks: [], projects: [], cursor: 0, hasMore: false });
    });

    describe('다른 유저의 변경이 함께 있을 때의 델타 (T324)', () => {
      async function writeAs({ projects, tasks }: Stores, userId: string) {
        const { project } = await projects.create({ userId, name: '계획', color: 'blue' });
        const kept = await tasks.create({ ...TASK_INPUT, userId });
        const removed = await tasks.create({ ...TASK_INPUT, userId });
        await tasks.remove({ userId, id: removed.id });
        return {
          projects: [{ ...project, syncSeq: 1, deleted: false }],
          tasks: [
            { ...kept, syncSeq: 2, deleted: false },
            { ...removed, version: 2, syncSeq: 4, deleted: true },
          ],
          cursor: 4,
          hasMore: false,
        };
      }

      it('번호가 같아도 자기 프로젝트·태스크·tombstone만 내려준다', async () => {
        const stores = await setup();
        const written = { a: await writeAs(stores, USER_A), b: await writeAs(stores, USER_B) };
        const received = {
          a: await stores.taskSync.changes({ userId: USER_A, cursor: 0 }),
          b: await stores.taskSync.changes({ userId: USER_B, cursor: 0 }),
        };
        expect(received).toEqual(written);
      });

      it('다른 유저의 변경이 더 많아도 페이지는 자기 변경에서만 끊긴다', async () => {
        const stores = await setup();
        await writeAs(stores, USER_B);
        await stores.projects.create({ userId: USER_B, name: '일상', color: 'mint' });
        const mine = await stores.tasks.create(TASK_INPUT);
        expect(await stores.taskSync.changes({ userId: USER_A, cursor: 0, limit: 1 })).toEqual({
          tasks: [{ ...mine, syncSeq: 1, deleted: false }],
          projects: [],
          cursor: 1,
          hasMore: false,
        });
      });

      it('한 유저의 tombstone을 정리해도 다른 유저의 커서는 만료되지 않는다', async () => {
        const stores = await setup();
        const gone = await stores.tasks.create(TASK_INPUT);
        const cursorBeforeRemoval = await cursorOf(stores.taskSync, USER_A);
        await stores.tasks.remove({ userId: USER_A, id: gone.id });
        await stores.pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 });
        const theirs = await writeAs(stores, USER_B);

        await expect(stores.taskSync.changes({ userId: USER_A, cursor: cursorBeforeRemoval })).rejects.toMatchObject(
          new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED),
        );
        expect(await stores.taskSync.changes({ userId: USER_B, cursor: cursorBeforeRemoval })).toEqual({
          ...theirs,
          projects: [],
        });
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
}

it('다른 Pod가 지우는 사이에 온 remove는 그 삭제를 보고 아무것도 바꾸지 않는다 (sql, T317)', async () => {
  const db = await testDatabase();
  await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
  const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
  const task = await tasks.create(TASK_INPUT); // seq 1
  const first = await db.startTransaction().execute();
  await sql`select pg_advisory_xact_lock(hashtext(${USER_A}))`.execute(first);
  const late = tasks.remove({ userId: USER_A, id: task.id });
  await waitForLockWaiters(db, 1);
  await first.updateTable('tasks').set({ deleted_at: new Date(), sync_seq: 2, version: 2 }).where('id', '=', task.id).execute();
  await first.updateTable('sync_counters').set({ seq: 2 }).where('user_id', '=', USER_A).execute();
  await first.commit().execute();

  await late;
  expect(await new SqlTaskSyncReader(db).changes({ userId: USER_A, cursor: 1 })).toEqual({
    tasks: [{ ...task, version: 2, syncSeq: 2, deleted: true }],
    projects: [],
    cursor: 2,
    hasMore: false,
  });
});

const RACED_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';

const RACED_CREATES = [
  {
    kind: '태스크',
    notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND,
    insertFirst: (trx: Kysely<DatabaseSchema>) =>
      trx
        .insertInto('tasks')
        .values({
          id: RACED_ID,
          user_id: USER_A,
          title: '먼저',
          date: '2026-07-04',
          start_at: '09:00',
          duration_min: 30,
          status: 'todo',
          position: 'a0',
          sync_seq: 1,
        })
        .execute(),
    create: (db: RequestDatabase, name: string) =>
      new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser).create({ ...TASK_INPUT, userId: USER_B, id: RACED_ID, title: name }),
    rows: (db: Kysely<DatabaseSchema>) => db.selectFrom('tasks').select(['user_id as userId', 'title as name']).execute(),
  },
  {
    kind: '프로젝트',
    notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND,
    insertFirst: (trx: Kysely<DatabaseSchema>) =>
      trx
        .insertInto('projects')
        .values({ id: RACED_ID, user_id: USER_A, name: '먼저', color: 'blue', position: 'a0', sync_seq: 1 })
        .execute(),
    create: (db: RequestDatabase, name: string) =>
      new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser).create({ userId: USER_B, id: RACED_ID, name, color: 'blue' }),
    rows: (db: Kysely<DatabaseSchema>) => db.selectFrom('projects').select(['user_id as userId', 'name']).execute(),
  },
];

describe.each(RACED_CREATES)('두 사용자가 같은 ID로 동시에 만들기 — $kind (sql)', ({ notFound, insertFirst, create, rows }) => {
  async function open() {
    const db = await testDatabase();
    for (const id of [USER_A, USER_B]) {
      await db
        .insertInto('users')
        .values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' })
        .execute();
    }
    return db;
  }

  it('먼저 넣은 쪽이 커밋하면 늦은 쪽은 NOT_FOUND이고 seq를 쓰지 않는다', async () => {
    const db = await open();
    const first = await db.startTransaction().execute();
    await insertFirst(first);
    const late = rejectionOf(create(db, '나중'));
    await waitForLockWaiters(db, 1);
    await first.commit().execute();

    expect(await late).toMatchObject(new DomainError(notFound));
    expect(await rows(db)).toEqual([{ userId: USER_A, name: '먼저' }]);
    expect(await currentSyncSeq(db, USER_B)).toBe(0);
  });

  it('먼저 넣은 쪽이 되돌리면 늦은 쪽이 그 ID로 만든다', async () => {
    const db = await open();
    const first = await db.startTransaction().execute();
    await insertFirst(first);
    const late = create(db, '나중');
    await waitForLockWaiters(db, 1);
    await first.rollback().execute();

    await late;
    expect(await rows(db)).toEqual([{ userId: USER_B, name: '나중' }]);
    expect(await currentSyncSeq(db, USER_B)).toBe(1);
  });

  it('ID가 아닌 제약을 어기면 NOT_FOUND로 바꾸지 않고 DB 오류를 그대로 던진다', async () => {
    const db = await open();
    expect(await rejectionOf(create(db, ''))).toMatchObject({ code: '23514' });
    expect(await rows(db)).toEqual([]);
  });
});

describe('새 행의 자리(position) (sql)', () => {
  it.each(['tasks', 'projects'] as const)('%s의 새 행은 그 유저가 그 표에 둔 마지막 행 뒤에 붙는다', async (table) => {
    const db = await testDatabase();
    for (const id of [USER_A, USER_B]) {
      await db
        .insertInto('users')
        .values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' })
        .execute();
    }
    const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
    const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser);
    const create = {
      tasks: (userId: string) => tasks.create({ ...TASK_INPUT, userId }),
      projects: (userId: string) => projects.create({ userId, name: '계획', color: 'blue' }),
    };
    await create[table](USER_B);
    await create[table === 'tasks' ? 'projects' : 'tasks'](USER_A);
    await create[table](USER_A);
    await create[table](USER_A);
    await create[table](USER_A);

    const rows = await db.selectFrom(table).select('position').where('user_id', '=', USER_A).orderBy('sync_seq').execute();
    const first = orderKeyAfter(null);
    const second = orderKeyAfter(first);
    expect(rows.map(({ position }) => position)).toEqual([first, second, orderKeyAfter(second)]);
  });
});

describe('사용자당 상한을 빠뜨린 저장소 (sql)', () => {
  it('타입 오류다', async () => {
    const db = await testDatabase();
    // @ts-expect-error
    expect(new SqlTaskStore(db)).toBeDefined();
    // @ts-expect-error
    expect(new SqlProjectStore(db)).toBeDefined();
  });
});

describe('지워진 프로젝트의 ID로 다시 만들기 (sql)', () => {
  it('주인에게도 다른 사용자에게도 PROJECT_NOT_FOUND이고 새 행을 만들지 않는다', async () => {
    const db = await testDatabase();
    await db
      .insertInto('users')
      .values([
        { id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' },
        { id: USER_B, email: 'b@tooday.app', name: 'b', password_hash: 'x' },
      ])
      .execute();
    const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser);
    const input = { userId: USER_A, id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b', name: '계획', color: 'blue' } as const;
    await projects.create(input);
    await db.updateTable('projects').set({ deleted_at: new Date() }).where('id', '=', input.id).execute();
    const taskSync = new SqlTaskSyncReader(db);
    const before = await taskSync.changes({ userId: USER_A, cursor: 0 });
    for (const userId of [USER_A, USER_B]) {
      await expect(projects.create({ ...input, userId })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND),
      );
    }
    expect(await projects.listByUser(USER_A)).toEqual([]);
    expect(await taskSync.changes({ userId: USER_A, cursor: 0 })).toEqual(before);
  });
});

describe('델타 페이지 — 한 쓰기가 여러 행에 같은 seq를 찍은 경우 (sql)', () => {
  it('같은 seq의 행들은 한 페이지에 함께 오고 limit은 seq 수로 센다', async () => {
    const db = await testDatabase();
    await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
    const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
    const taskSync = new SqlTaskSyncReader(db);
    const a = await tasks.create(TASK_INPUT); // seq 1
    const b = await tasks.create(TASK_INPUT); // seq 2 → 1
    const c = await tasks.create(TASK_INPUT); // seq 3 → 2
    await db.updateTable('tasks').set({ sync_seq: 1 }).where('id', '=', b.id).execute();
    await db.updateTable('tasks').set({ sync_seq: 2 }).where('id', '=', c.id).execute();

    const first = await taskSync.changes({ userId: USER_A, cursor: 0, limit: 1 });
    expect(first.tasks.map((task) => task.id).sort()).toEqual([a.id, b.id].sort());
    expect(first).toMatchObject({ cursor: 1, hasMore: true });
    const rest = await taskSync.changes({ userId: USER_A, cursor: first.cursor, limit: 1 });
    expect(rest).toMatchObject({ tasks: [{ id: c.id }], cursor: 3, hasMore: false });
  });
});

describe('밀린 일 — 목록과 전체 개수를 쿼리 하나로 (sql)', () => {
  it('listOverdue는 limit개 목록과 limit 무관 전체 개수를 한 쿼리로 읽는다', async () => {
    const db = await testDatabase();
    await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
    const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
    await tasks.create({ ...TASK_INPUT, date: '2026-07-01' });
    await tasks.create({ ...TASK_INPUT, date: '2026-07-02' });
    const queries: string[] = [];
    const counted = db.withPlugin({
      transformQuery: ({ node }) => {
        queries.push(node.kind);
        return node;
      },
      transformResult: async ({ result }) => result,
    });

    const overdue = await new SqlTaskReader(counted).listOverdue({ userId: USER_A, before: '2026-07-06', limit: 1 });

    expect(overdue.tasks.map((task) => task.date)).toEqual(['2026-07-01']);
    expect(overdue.count).toBe(2);
    expect(queries).toEqual(['SelectQueryNode']);
  });
});
