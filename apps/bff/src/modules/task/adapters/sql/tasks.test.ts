import { describe, expect, it } from 'bun:test';
import { type RootOperationNode, SelectQueryNode, sql } from 'kysely';
import { SqlProjectStore, SqlTaskReader, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { TASK_INPUT, USER_A } from '#bff/modules/task/adapters/stores.fixture';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import { ownerDatabase, testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';

it('다른 Pod가 지우는 사이에 온 remove는 그 삭제를 보고 아무것도 바꾸지 않는다 (sql, T317)', async () => {
  const db = await testDatabase();
  await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
  const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS);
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

describe('밀린 일 — 목록과 전체 개수를 쿼리 하나로 (sql)', () => {
  it('listOverdue는 limit개 목록과 limit 무관 전체 개수를 한 쿼리로 읽는다', async () => {
    const db = await testDatabase();
    await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
    const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS);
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

interface PlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  'Index Name'?: string;
  Plans?: PlanNode[];
}

const taskScans = (node: PlanNode): string[] => [
  ...(node['Relation Name'] === 'tasks' ? [`${node['Node Type']}: ${node['Index Name']}`] : []),
  ...(node.Plans ?? []).flatMap(taskScans),
];

async function selectsSentBy(db: RequestDatabase, run: (db: RequestDatabase) => Promise<unknown>): Promise<RootOperationNode[]> {
  const selects: RootOperationNode[] = [];
  const recording = db.withPlugin({
    transformQuery: ({ node }) => {
      if (SelectQueryNode.is(node)) selects.push(node);
      return node;
    },
    transformResult: async ({ result }) => result,
  });
  await run(Object.assign(recording, { userWriteTurns: db.userWriteTurns }));
  return selects;
}

async function indexPlans(db: RequestDatabase, selects: RootOperationNode[]): Promise<string[]> {
  await sql`analyze tasks`.execute(await ownerDatabase());
  return db.transaction().execute(async (trx) => {
    await sql`set local enable_seqscan = off`.execute(trx);
    await sql`set local enable_bitmapscan = off`.execute(trx);
    const scans: string[] = [];
    for (const select of selects) {
      const { rows } = await sql<{ 'QUERY PLAN': { Plan: PlanNode }[] }>`
        explain (format json) ${{ toOperationNode: () => select }}
      `.execute(trx);
      scans.push(...rows.flatMap((row) => row['QUERY PLAN'].flatMap(({ Plan }) => taskScans(Plan))));
    }
    return scans;
  });
}

describe('업무를 세는 문장은 인덱스만으로 답할 수 있다 (sql, T357)', () => {
  const COUNT_INDEX_ONLY = 'Index Only Scan: tasks_user_id_project_id_status_deleted_at';

  async function withMostlyDeletedTasks(): Promise<RequestDatabase> {
    const db = await testDatabase();
    await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
    const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS);
    const { project } = await projects.create({ userId: USER_A, name: '계획', color: 'blue' });
    await new SqlTaskStore(db, DEFAULT_USER_QUOTAS).create({ ...TASK_INPUT, projectId: project.id });
    await sql`
      insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, deleted_at)
      select gen_random_uuid(), user_id, project_id, title, date, start_at, duration_min, status, position, now()
      from tasks cross join generate_series(1, 200)
    `.execute(db);
    return db;
  }

  it('프로젝트별 집계', async () => {
    const db = await withMostlyDeletedTasks();
    const selects = await selectsSentBy(db, (recording) => new SqlTaskReader(recording).countsByProject(USER_A));

    expect(await indexPlans(db, selects)).toEqual([COUNT_INDEX_ONLY]);
  });

  it('업무를 만들 때 먼저 하는 상한 확인', async () => {
    const db = await withMostlyDeletedTasks();
    const selects = await selectsSentBy(db, (recording) => new SqlTaskStore(recording, DEFAULT_USER_QUOTAS).create(TASK_INPUT));

    expect(await indexPlans(db, selects.slice(0, 1))).toEqual([COUNT_INDEX_ONLY]);
  });
});

it('밀린 일은 끝냈거나 지운 업무를 읽지 않고 찾을 수 있다 (sql, T371)', async () => {
  const db = await testDatabase();
  await db.insertInto('users').values({ id: USER_A, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
  await new SqlTaskStore(db, DEFAULT_USER_QUOTAS).create(TASK_INPUT);
  await sql`
    insert into tasks (id, user_id, title, date, start_at, duration_min, status, position, deleted_at)
    select gen_random_uuid(), user_id, title, date, start_at, duration_min, past.status, position, past.deleted_at
    from tasks
    cross join (values ('done', null), ('todo', now())) as past (status, deleted_at)
    cross join generate_series(1, 200)
  `.execute(db);
  const listOverdue = (recording: RequestDatabase) =>
    new SqlTaskReader(recording).listOverdue({ userId: USER_A, before: '9999-12-31', limit: 20 });
  const selects = await selectsSentBy(db, listOverdue);

  expect(await indexPlans(db, selects)).toEqual(['Index Scan: tasks_user_id_date_start_at_unfinished']);
  expect((await listOverdue(db)).count).toBe(1);
});
