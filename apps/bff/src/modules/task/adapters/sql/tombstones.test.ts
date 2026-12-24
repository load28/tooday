import { expect, it } from 'bun:test';
import { RawNode, type RootOperationNode, sql } from 'kysely';
import { SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import { ownerDatabase, testDatabase } from '#bff/platform/db/testing';

interface PlanNode {
  'Relation Name'?: string;
  'Index Cond'?: string;
  Plans?: PlanNode[];
}

const taskIndexConditions = (node: PlanNode): (string | undefined)[] => [
  ...(node['Relation Name'] === 'tasks' ? [node['Index Cond']] : []),
  ...(node.Plans ?? []).flatMap(taskIndexConditions),
];

const DELETED_BEFORE = new Date('2021-01-01T00:00:00Z');

async function seedUsersWithDeletedProject() {
  const db = await testDatabase();
  await sql`
    insert into users (id, email, name, password_hash)
    select md5('user' || u)::uuid, 'user' || u || '@tooday.app', 'user', 'x' from generate_series(1, 20) u
  `.execute(db);
  await sql`
    insert into projects (id, user_id, name, color, position, deleted_at)
    select md5('project' || u || '-' || p)::uuid, md5('user' || u)::uuid, 'project', 'blue', 'a0',
      case when p = 3 then timestamptz '2020-01-01' end
    from generate_series(1, 20) u, generate_series(1, 3) p
  `.execute(db);
  await sql`
    insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position)
    select gen_random_uuid(), user_id, id, 'task', '2026-07-04', '09:00', 30, 'todo', 'a0'
    from projects, generate_series(1, 10) where deleted_at is null
  `.execute(db);
  await sql`analyze users, projects, tasks`.execute(await ownerDatabase());
  return db;
}

it('프로젝트를 가리키는 업무를 그 사용자의 업무에서만 찾는다 (sql, T361)', async () => {
  const db = await seedUsersWithDeletedProject();
  const statements: RootOperationNode[] = [];
  const recording = db.withPlugin({
    transformQuery: ({ node }) => {
      if (RawNode.is(node)) statements.push(node);
      return node;
    },
    transformResult: async ({ result }) => result,
  });
  await new SqlTombstonePruner(recording).pruneTombstones({ deletedBefore: DELETED_BEFORE, limit: 100 });
  const [, pruneProjects] = statements;
  if (!pruneProjects) throw new Error('프로젝트를 정리하는 문장이 없다');

  const conditions = await db.transaction().execute(async (trx) => {
    await sql`set local enable_seqscan = off`.execute(trx);
    await sql`set local enable_bitmapscan = off`.execute(trx);
    const { rows } = await sql<{ 'QUERY PLAN': { Plan: PlanNode }[] }>`
      explain (format json) ${{ toOperationNode: () => pruneProjects }}
    `.execute(trx);
    return rows.flatMap((row) => row['QUERY PLAN'].flatMap(({ Plan }) => taskIndexConditions(Plan)));
  });

  expect(conditions).toEqual([expect.stringContaining('(user_id = p.user_id) AND (project_id = p.id)')]);
});

it('지운 업무만 가리키는 프로젝트는 지운다 (sql, T361)', async () => {
  const db = await seedUsersWithDeletedProject();
  await sql`
    insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position, deleted_at)
    select gen_random_uuid(), user_id, id, 'task', '2026-07-04', '09:00', 30, 'todo', 'a0', now()
    from projects where deleted_at is not null
  `.execute(db);

  const pruned = await new SqlTombstonePruner(db).pruneTombstones({ deletedBefore: DELETED_BEFORE, limit: 100 });

  expect(pruned).toEqual({ tasks: 0, projects: 20 });
});
