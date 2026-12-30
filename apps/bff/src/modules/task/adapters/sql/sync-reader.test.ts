import { afterAll, expect, it } from 'bun:test';
import type { TaskScope } from '@tooday/shared';
import {
  Kysely,
  type PostgresCursor,
  PostgresDialect,
  type PostgresPool,
  type PostgresPoolClient,
  type PostgresQueryResult,
  SelectQueryNode,
  TableNode,
} from 'kysely';
import pg from 'pg';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import type { TaskSyncReader } from '#bff/modules/task/ports';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';

const USER = '00000000-0000-7000-8000-00000000000a';
const PROJECT = '00000000-0000-7000-8000-0000000000b1';
const DELETED_PROJECT = '00000000-0000-7000-8000-0000000000b2';
const TASK = '00000000-0000-7000-8000-0000000000c1';
const DELETED_TASK = '00000000-0000-7000-8000-0000000000c2';
const WEEK = { from: '2026-07-01', to: '2026-07-07' };
const TASK_INPUT = { userId: USER, projectId: PROJECT, date: '2026-07-04', startAt: '09:00', durationMin: 30 };

const connections = new pg.Pool({ connectionString: pgAppTestUrl });
afterAll(() => connections.end());

function writeAfterEveryRead(pool: PostgresPool, write: () => Promise<unknown>): PostgresPool {
  let turn: Promise<unknown> = Promise.resolve();

  function takeTurns(client: PostgresPoolClient): PostgresPoolClient {
    async function send<R>(sql: string, parameters: ReadonlyArray<unknown>): Promise<PostgresQueryResult<R>> {
      const result = await client.query<R>(sql, parameters);
      if (result.command === 'SELECT') await write();
      return result;
    }

    function query<R>(sql: string, parameters: ReadonlyArray<unknown>): Promise<PostgresQueryResult<R>>;
    function query<R>(cursor: PostgresCursor<R>): PostgresCursor<R>;
    function query<R>(
      target: string | PostgresCursor<R>,
      parameters: ReadonlyArray<unknown> = [],
    ): Promise<PostgresQueryResult<R>> | PostgresCursor<R> {
      if (typeof target !== 'string') throw new Error('writeAfterEveryRead does not take cursors');
      const answer = turn.then(() => send<R>(target, parameters));
      turn = answer.catch(() => undefined);
      return answer;
    }

    return { processID: client.processID, query, release: () => client.release() };
  }

  return { options: pool.options, end: () => pool.end(), connect: async () => takeTurns(await pool.connect()) };
}

async function setup() {
  const db = await testDatabase();
  const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS);
  const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS);
  const pruner = new SqlTombstonePruner(db);

  await db.insertInto('users').values({ id: USER, email: 'a@tooday.app', name: 'a', password_hash: 'x' }).execute();
  await projects.create({ userId: USER, id: PROJECT, name: '앱', color: 'blue' });
  await tasks.create({ ...TASK_INPUT, id: TASK, title: '읽기 전' });
  await tasks.create({ ...TASK_INPUT, id: DELETED_TASK, title: '지운 일' });
  await tasks.remove({ userId: USER, id: DELETED_TASK });
  await projects.create({ userId: USER, id: DELETED_PROJECT, name: '지운 앱', color: 'blue' });
  await db.updateTable('projects').set({ deleted_at: new Date() }).where('id', '=', DELETED_PROJECT).execute();

  const writeEverything = async () => {
    await tasks.update({ userId: USER, id: TASK, patch: { title: '읽는 사이' } });
    await projects.create({ userId: USER, name: '읽는 사이', color: 'mint' });
    await pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 1_000), limit: 10 });
  };
  const disturbedDb = new Kysely<DatabaseSchema>({
    dialect: new PostgresDialect({ pool: writeAfterEveryRead(connections, writeEverything) }),
  });
  return { db, undisturbed: new SqlTaskSyncReader(db), disturbed: new SqlTaskSyncReader(disturbedDb) };
}

const tablesOf = ({ from }: SelectQueryNode): string[] =>
  (from?.froms ?? []).filter(TableNode.is).map(({ table }) => table.identifier.name);

type Read = (reader: TaskSyncReader) => Promise<unknown>;

const READS: Record<keyof TaskSyncReader, Record<string, Read>> & { snapshot: Record<TaskScope['kind'], Read> } = {
  snapshot: {
    range: (reader) => reader.snapshot({ userId: USER, scope: { kind: 'range', ...WEEK } }),
    project: (reader) => reader.snapshot({ userId: USER, scope: { kind: 'project', projectId: PROJECT } }),
    task: (reader) => reader.snapshot({ userId: USER, scope: { kind: 'task', id: TASK } }),
    projects: (reader) => reader.snapshot({ userId: USER, scope: { kind: 'projects' } }),
  },
  range: {
    기간: (reader) => reader.range({ userId: USER, ...WEEK }),
  },
  changes: {
    전부: (reader) => reader.changes({ userId: USER, cursor: 1 }),
    '바뀐 것이 없음': (reader) => reader.changes({ userId: USER, cursor: 5 }),
    '다음 페이지가 있음': (reader) => reader.changes({ userId: USER, cursor: 1, limit: 1 }),
    '마지막 페이지': (reader) => reader.changes({ userId: USER, cursor: 1, limit: 3 }),
  },
};

const CASES = Object.entries(READS).flatMap(([method, reads]) =>
  Object.entries(reads).map(([name, read]): [string, Read] => [`${method}(${name})`, read]),
);

it.each(CASES)('%s: 읽기마다 그 뒤에 다른 쓰기가 끝나도 읽기 시작한 때의 답을 준다', async (_, read) => {
  const { undisturbed, disturbed } = await setup();
  const before = await read(undisturbed);

  expect(await read(disturbed)).toEqual(before);
  expect(await read(undisturbed).catch((error: unknown) => error)).not.toEqual(before);
});

it.each([
  { name: '바뀐 것이 없으면 번호만', request: { cursor: 5, limit: 3 }, reads: ['users'] },
  {
    name: '남은 번호가 limit을 넘지 않으면 번호와 바뀐 행만',
    request: { cursor: 2, limit: 3 },
    reads: ['users', 'tasks', 'projects'],
  },
  { name: 'limit이 없으면 번호와 바뀐 행만', request: { cursor: 1 }, reads: ['users', 'tasks', 'projects'] },
  {
    name: '남은 번호가 limit을 넘으면 끊을 자리까지',
    request: { cursor: 1, limit: 3 },
    reads: ['users', 'tasks', 'projects', 'tasks', 'projects'],
  },
])('changes는 $name 읽는다 (T374)', async ({ request, reads }) => {
  const { db } = await setup();
  const tables: string[] = [];
  const recording = db.withPlugin({
    transformQuery: ({ node }) => {
      if (SelectQueryNode.is(node)) tables.push(...tablesOf(node));
      return node;
    },
    transformResult: async ({ result }) => result,
  });

  await new SqlTaskSyncReader(recording).changes({ userId: USER, ...request });

  expect(tables).toEqual([...reads]);
});
