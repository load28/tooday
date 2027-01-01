import { afterEach, describe, expect, it } from 'bun:test';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import pg from 'pg';
import { tryJobLock } from '#bff/platform/db/job-lock';
import {
  MIGRATION_LOCK_NAME,
  MIGRATION_LOCK_WAIT,
  MIGRATION_YIELD_RETRY,
  type MigrationLockWait,
  migrateToLatest,
} from '#bff/platform/db/migrate';
import { type AppMigration, StaticMigrationProvider } from '#bff/platform/db/migrations';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { pgTestUrl, waitForLockWaiters } from '#bff/platform/db/testing';
import { recordingLogger, silentLogger } from '#bff/platform/testing';

const TIMEOUTS = { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 };

type MigrateOptions = Parameters<typeof migrateToLatest>[1];

const migrate = (db: Kysely<DatabaseSchema>, options: Partial<MigrateOptions> = {}) =>
  migrateToLatest(db, { logger: silentLogger, ...options });

const scratchDatabases: string[] = [];
const scratchRoles: string[] = [];

async function withAdmin<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const admin = new URL(pgTestUrl);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function scratchDatabaseUrl(): Promise<string> {
  const name = `tooday_migrate_${crypto.randomUUID().replaceAll('-', '')}`;
  await withAdmin((client) => client.query(`create database ${pg.escapeIdentifier(name)}`));
  scratchDatabases.push(name);
  const url = new URL(pgTestUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

const dropDatabase = (name: string) =>
  withAdmin((client) => client.query(`drop database ${pg.escapeIdentifier(name)} with (force)`));

const dropRole = (name: string) => withAdmin((client) => client.query(`drop role ${pg.escapeIdentifier(name)}`));

afterEach(async () => {
  const databases = await Promise.allSettled(scratchDatabases.splice(0).map(dropDatabase));
  const roles = await Promise.allSettled(scratchRoles.splice(0).map(dropRole));
  const failures = [...databases, ...roles].filter((result) => result.status === 'rejected').map(({ reason }) => reason);
  if (failures.length > 0) throw new AggregateError(failures, '임시 DB나 역할을 지우지 못했다');
});

const provider = (migrations: Record<string, AppMigration>) => ({ getMigrations: async () => migrations });

async function migrationDatabase(): Promise<Kysely<DatabaseSchema>> {
  return createPostgresMigrationDatabase({ url: await scratchDatabaseUrl(), timeouts: TIMEOUTS, logger: silentLogger });
}

async function tableExists(db: Kysely<DatabaseSchema>, table: string): Promise<boolean> {
  const { rows } = await sql<{ name: string | null }>`select to_regclass(${table})::text as name`.execute(db);
  return rows[0]?.name !== null;
}

async function appliedNames(db: Kysely<DatabaseSchema>): Promise<string[]> {
  const { rows } = await sql<{ name: string }>`select name from kysely_migration order by name`.execute(db);
  return rows.map((row) => row.name);
}

const yielded = (migration: string, retryInMs: number) => ({
  level: 'warn' as const,
  message: 'migration_yielded',
  fields: { migration, code: '55P03', message: 'canceling statement due to lock timeout', retryInMs },
});

function signal(): { wait: Promise<void>; open: () => void } {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

async function indexState(
  db: Kysely<DatabaseSchema>,
  index: string,
): Promise<{ indisvalid: boolean; indisunique: boolean; definition: string }[]> {
  const { rows } = await sql<{ indisvalid: boolean; indisunique: boolean; definition: string }>`
    select i.indisvalid, i.indisunique, pg_get_indexdef(i.indexrelid) as definition
    from pg_index i where i.indexrelid = ${index}::regclass
  `.execute(db);
  return rows;
}

const allMigrationNames = async () => Object.keys(await new StaticMigrationProvider().getMigrations());

const migrationsThrough = async (last: string) =>
  provider(
    Object.fromEntries(Object.entries(await new StaticMigrationProvider().getMigrations()).filter(([name]) => name <= last)),
  );

describe('migrateToLatest', () => {
  it('마이그레이션마다 자기 트랜잭션에서 돌아, 실패한 것만 되돌리고 앞서 성공한 것은 남긴다', async () => {
    const db = await migrationDatabase();
    try {
      const run = migrate(db, {
        provider: provider({
          '0001_ok': {
            async up(db) {
              await sql`create table ok_table (id int)`.execute(db);
            },
          },
          '0002_fails': {
            async up(db) {
              await sql`create table half_table (id int)`.execute(db);
              await sql`select 1 / 0`.execute(db);
            },
          },
        }),
      });

      await expect(run).rejects.toThrow('division by zero');
      expect(await appliedNames(db)).toEqual(['0001_ok']);
      expect(await tableExists(db, 'ok_table')).toBe(true);
      expect(await tableExists(db, 'half_table')).toBe(false);
    } finally {
      await db.destroy();
    }
  });

  it('outsideTransaction 마이그레이션은 트랜잭션 밖에서 돌아 CREATE INDEX CONCURRENTLY가 성공한다', async () => {
    const db = await migrationDatabase();
    try {
      const { applied } = await migrate(db, {
        provider: provider({
          '0001_table': {
            async up(db) {
              await sql`create table items (id int)`.execute(db);
            },
          },
          '0002_index': {
            outsideTransaction: true,
            async up(db) {
              await sql`create index concurrently items_id on items (id)`.execute(db);
            },
          },
        }),
      });

      expect(applied).toEqual(['0001_table', '0002_index']);
      expect(await tableExists(db, 'items_id')).toBe(true);
    } finally {
      await db.destroy();
    }
  });

  it('CIC 마이그레이션이 도는 동안 다른 실행기는 잠금을 다시 시도하며 기다려, 교착 없이 한 실행기가 끝까지 적용한다', async () => {
    const url = await scratchDatabaseUrl();
    const first = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
    const second = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
    try {
      const firstBeforeIndex = signal();
      const buildIndex = signal();
      const secondWaiting = signal();
      const secondRetry = signal();
      const migrations = provider({
        '0001_table': {
          async up(db) {
            await sql`create table items (id int)`.execute(db);
          },
        },
        '0002_index': {
          outsideTransaction: true,
          async up(db) {
            firstBeforeIndex.open();
            await buildIndex.wait;
            await sql`create index concurrently items_id on items (id)`.execute(db);
          },
        },
      });
      const secondLockWait: MigrationLockWait = {
        retryIntervalMs: 1_000,
        retries: 1,
        sleep: async () => {
          secondWaiting.open();
          await secondRetry.wait;
        },
      };

      const firstRun = migrate(first, { provider: migrations });
      await firstBeforeIndex.wait;
      const secondRun = migrate(second, { provider: migrations, lockWait: secondLockWait });
      await secondWaiting.wait;
      buildIndex.open();

      expect(await firstRun).toEqual({ applied: ['0001_table', '0002_index'] });
      secondRetry.open();
      expect(await secondRun).toEqual({ applied: [] });
      expect(await appliedNames(first)).toEqual(['0001_table', '0002_index']);
      expect(await indexState(first, 'items_id')).toEqual([
        { indisvalid: true, indisunique: false, definition: 'CREATE INDEX items_id ON public.items USING btree (id)' },
      ]);
    } finally {
      await Promise.all([first.destroy(), second.destroy()]);
    }
  });

  it('잠금은 기본으로 1초 간격으로 1시간까지 다시 시도한다', () => {
    expect(MIGRATION_LOCK_WAIT).toMatchObject({ retryIntervalMs: 1_000, retries: 3_600 });
  });

  it('잠금을 retries번 다시 시도해도 잡지 못하면 아무것도 적용하지 않고 실패한다', async () => {
    const url = await scratchDatabaseUrl();
    const holder = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
    const db = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
    try {
      await holder.connection().execute(async (conn) => {
        expect(await tryJobLock(conn, MIGRATION_LOCK_NAME)).toBe(true);
        const sleeps: number[] = [];
        const run = migrate(db, {
          provider: provider({
            '0001_ok': {
              async up(db) {
                await sql`create table ok_table (id int)`.execute(db);
              },
            },
          }),
          lockWait: {
            retryIntervalMs: 1_000,
            retries: 2,
            sleep: async (ms) => {
              sleeps.push(ms);
            },
          },
        });

        await expect(run).rejects.toThrow('마이그레이션 잠금을 2번 다시 시도해도 잡지 못했다');
        expect(sleeps).toEqual([1_000, 1_000]);
        expect(await tableExists(db, 'ok_table')).toBe(false);
      });
    } finally {
      await Promise.all([holder.destroy(), db.destroy()]);
    }
  });
});

async function insertDuplicateTasks(db: Kysely<DatabaseSchema>): Promise<void> {
  await sql`
    insert into users (id, email, name, password_hash) values (gen_random_uuid(), 'a@example.com', 'a', 'x')
  `.execute(db);
  await sql`
    insert into tasks (id, user_id, title, date, start_at, duration_min, status, position)
    select gen_random_uuid(), id, 't', '2026-01-01', '09:00', 30, 'todo', 'a0' from users cross join generate_series(1, 2)
  `.execute(db);
}

async function insertDuplicateChildTokens(db: Kysely<DatabaseSchema>): Promise<void> {
  await sql`
    insert into users (id, email, name, password_hash) values (gen_random_uuid(), 'a@example.com', 'a', 'x')
  `.execute(db);
  await sql`
    insert into refresh_tokens
      (token_hash, user_id, session_id, parent_session_id, expires_at, absolute_expires_at, session_created_at)
    select n::text, id, gen_random_uuid(), id, now(), now(), now() from users cross join generate_series(1, 2) n
  `.execute(db);
}

const CONCURRENT_INDEXES = [
  {
    migration: '0010_tasks_user_id_position',
    previous: '0009_drop_task_completed_at',
    table: 'tasks',
    index: 'tasks_user_id_position',
    columns: 'user_id, position',
    unique: false,
    definition: 'CREATE INDEX tasks_user_id_position ON public.tasks USING btree (user_id, "position")',
    insertDuplicates: insertDuplicateTasks,
  },
  {
    migration: '0013_audit_events_occurred_at',
    previous: '0012_app_role',
    table: 'audit_events',
    index: 'audit_events_occurred_at',
    columns: 'occurred_at',
    unique: false,
    definition: 'CREATE INDEX audit_events_occurred_at ON public.audit_events USING btree (occurred_at)',
    insertDuplicates: async (db: Kysely<DatabaseSchema>) => {
      await sql`
        insert into audit_events (id, event, user_id, occurred_at)
        select gen_random_uuid(), 'auth_signup', gen_random_uuid(), '2026-01-01' from generate_series(1, 2)
      `.execute(db);
    },
  },
  {
    migration: '0017_projects_user_id_id',
    previous: '0016_user_signup_key',
    table: 'projects',
    index: 'projects_user_id_id',
    columns: 'user_id',
    unique: true,
    definition: 'CREATE UNIQUE INDEX projects_user_id_id ON public.projects USING btree (user_id, id)',
    insertDuplicates: async (db: Kysely<DatabaseSchema>) => {
      await sql`
        insert into users (id, email, name, password_hash) values (gen_random_uuid(), 'a@example.com', 'a', 'x')
      `.execute(db);
      await sql`
        insert into projects (id, user_id, name, color, position)
        select gen_random_uuid(), id, 'p', 'blue', 'a0' from users cross join generate_series(1, 2)
      `.execute(db);
    },
  },
  {
    migration: '0021_tasks_project_count_index',
    previous: '0020_drop_tasks_project_id_fkey',
    table: 'tasks',
    index: 'tasks_user_id_project_id_status_deleted_at',
    columns: 'user_id, status',
    unique: false,
    definition:
      'CREATE INDEX tasks_user_id_project_id_status_deleted_at ON public.tasks USING btree (user_id, project_id, status, deleted_at)',
    insertDuplicates: insertDuplicateTasks,
  },
  {
    migration: '0023_tasks_unfinished_index',
    previous: '0022_drop_tasks_project_status_index',
    table: 'tasks',
    index: 'tasks_user_id_date_start_at_unfinished',
    columns: 'user_id, date',
    unique: false,
    definition:
      "CREATE INDEX tasks_user_id_date_start_at_unfinished ON public.tasks USING btree (user_id, date, start_at) WHERE ((deleted_at IS NULL) AND (status <> 'done'::text))",
    insertDuplicates: insertDuplicateTasks,
  },
  {
    migration: '0025_refresh_tokens_parent_session_id',
    previous: '0024_refresh_token_parent_session',
    table: 'refresh_tokens',
    index: 'refresh_tokens_parent_session_id',
    columns: 'parent_session_id',
    unique: false,
    definition:
      'CREATE INDEX refresh_tokens_parent_session_id ON public.refresh_tokens USING btree (parent_session_id) WHERE (parent_session_id IS NOT NULL)',
    insertDuplicates: insertDuplicateChildTokens,
  },
];

for (const { migration, previous, table, index, columns, unique, definition, insertDuplicates } of CONCURRENT_INDEXES) {
  describe(migration, () => {
    it('CONCURRENTLY 실패로 남은 INVALID 인덱스가 있어도 지우고 다시 만들어 유효한 인덱스로 끝난다', async () => {
      const db = await migrationDatabase();
      try {
        await migrate(db, { provider: await migrationsThrough(previous) });
        await insertDuplicates(db);
        await expect(sql.raw(`create unique index concurrently ${index} on ${table} (${columns})`).execute(db)).rejects.toThrow(
          'could not create unique index',
        );

        const { applied } = await migrate(db, { provider: await migrationsThrough(migration) });

        expect(applied).toEqual([migration]);
        expect(await indexState(db, index)).toEqual([{ indisvalid: true, indisunique: unique, definition }]);
      } finally {
        await db.destroy();
      }
    });
  });
}

describe('0018_tasks_own_project', () => {
  const [mine, others] = ['00000000-0000-7000-8000-00000000000a', '00000000-0000-7000-8000-00000000000b'];
  const [myProject, othersProject] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000b1'];

  async function withMismatchedTask(db: Kysely<DatabaseSchema>): Promise<void> {
    await sql`
      insert into users (id, email, name, password_hash)
      values (${mine}, 'a@example.com', 'a', 'x'), (${others}, 'b@example.com', 'b', 'x')
    `.execute(db);
    await sql`
      insert into projects (id, user_id, name, color, position)
      values (${myProject}, ${mine}, 'p', 'blue', 'a0'), (${othersProject}, ${others}, 'p', 'blue', 'a0')
    `.execute(db);
    await sql`
      insert into tasks (id, user_id, project_id, title, date, start_at, duration_min, status, position)
      values (gen_random_uuid(), ${mine}, ${othersProject}, 't', '2026-01-01', '09:00', 30, 'todo', 'a0')
    `.execute(db);
  }

  it('이미 어긋난 업무가 있어도 적용되고, 그 업무는 그대로 두며 새로 어긋나는 쓰기만 거절한다 (T337)', async () => {
    const db = await migrationDatabase();
    try {
      await migrate(db, { provider: await migrationsThrough('0016_user_signup_key') });
      await withMismatchedTask(db);

      const { applied } = await migrate(db, { provider: await migrationsThrough('0018_tasks_own_project') });
      expect(applied).toEqual(['0017_projects_user_id_id', '0018_tasks_own_project']);

      const update = (values: { status?: 'done'; project_id?: string }) =>
        db.updateTable('tasks').set(values).returning(['project_id', 'status']).execute();
      expect(await update({ status: 'done' })).toEqual([{ project_id: othersProject, status: 'done' }]);
      expect(await update({ project_id: myProject })).toEqual([{ project_id: myProject, status: 'done' }]);
      await expect(update({ project_id: othersProject })).rejects.toThrow('tasks_user_id_project_id_fkey');
    } finally {
      await db.destroy();
    }
  });

  it('어긋난 업무가 남아 있으면 확정에서 멈춰 옛 외래 키를 그대로 두고, 고친 뒤 다시 돌리면 남은 것부터 끝까지 적용한다 (T338)', async () => {
    const db = await migrationDatabase();
    const taskForeignKeys = async () => {
      const { rows } = await sql<{ conname: string; convalidated: boolean }>`
        select conname, convalidated from pg_constraint
        where conrelid = 'tasks'::regclass and confrelid = 'projects'::regclass order by conname
      `.execute(db);
      return rows;
    };
    try {
      await migrate(db, { provider: await migrationsThrough('0016_user_signup_key') });
      await withMismatchedTask(db);

      const throughDrop = await migrationsThrough('0020_drop_tasks_project_id_fkey');
      await expect(migrate(db, { provider: throughDrop })).rejects.toThrow('tasks_user_id_project_id_fkey');
      expect(await taskForeignKeys()).toEqual([
        { conname: 'tasks_project_id_fkey', convalidated: true },
        { conname: 'tasks_user_id_project_id_fkey', convalidated: false },
      ]);

      await db.updateTable('tasks').set({ project_id: null }).execute();
      const { applied } = await migrate(db, { provider: throughDrop });
      expect(applied).toEqual(['0019_validate_tasks_own_project', '0020_drop_tasks_project_id_fkey']);
      expect(await taskForeignKeys()).toEqual([{ conname: 'tasks_user_id_project_id_fkey', convalidated: true }]);
    } finally {
      await db.destroy();
    }
  });

  it('계정 삭제처럼 projects부터 잠근 트랜잭션과 겹치면, 읽기와 업무 쓰기를 막지 않고 기다린 뒤 교착 없이 적용한다 (T337)', async () => {
    const url = await scratchDatabaseUrl();
    const connect = () => createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
    const [db, deletion, observer] = [connect(), connect(), connect()];
    try {
      await migrate(db, { provider: await migrationsThrough('0017_projects_user_id_id') });
      const provider = await migrationsThrough('0018_tasks_own_project');

      const { run } = await deletion.transaction().execute(async (trx) => {
        await sql`lock table projects in row exclusive mode`.execute(trx);
        const run = migrate(db, { provider });
        await waitForLockWaiters(observer, 1);
        await sql`select id from projects for key share`.execute(observer);
        await sql`update tasks set title = title`.execute(observer);
        await sql`lock table tasks in row exclusive mode`.execute(trx);
        return { run };
      });

      expect(await run).toEqual({ applied: ['0018_tasks_own_project'] });
    } finally {
      await Promise.all([db, deletion, observer].map((connection) => connection.destroy()));
    }
  });
});

describe('앱의 요청에 물러나는 실행기 (T342)', () => {
  const connections: Kysely<DatabaseSchema>[] = [];

  afterEach(async () => {
    await Promise.all(connections.splice(0).map((connection) => connection.destroy()));
  });

  const addNote: AppMigration = {
    async up(db) {
      await sql`create table half_table (id int)`.execute(db);
      await sql`alter table items add column note text`.execute(db);
    },
  };

  async function withItems(...next: AppMigration[]) {
    const url = await scratchDatabaseUrl();
    const [db, app, observer] = [1, 2, 3].map(() =>
      createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger }),
    ) as [Kysely<DatabaseSchema>, Kysely<DatabaseSchema>, Kysely<DatabaseSchema>];
    connections.push(db, app, observer);
    const items: AppMigration = {
      async up(db) {
        await sql`create table items (id int)`.execute(db);
        await sql`create table owners (id int)`.execute(db);
      },
    };
    await migrate(db, { provider: provider({ '0001_items': items }) });
    const { lines, logger } = recordingLogger();
    const sleeps: number[] = [];
    const run = (waitsMs: number[], sleep: () => Promise<void> = async () => {}) =>
      migrate(db, {
        logger,
        provider: provider({
          '0001_items': items,
          ...Object.fromEntries(next.map((migration, index) => [`000${index + 2}_next`, migration])),
        }),
        yieldRetry: {
          waitsMs,
          sleep: async (ms) => {
            sleeps.push(ms);
            await sleep();
          },
        },
      });
    return { db, app, observer, run, lines, sleeps };
  }

  const APPLIED = { applied: ['0002_next'] };

  it('잠금을 얻지 못하면 모두 되돌려 앱을 막지 않으며 쉬었다가, 다시 해 적용한다', async () => {
    const { db, app, observer, run, lines, sleeps } = await withItems(addNote);
    const appDone = signal();
    const { migrated } = await app.transaction().execute(async (trx) => {
      await sql`select count(*) from items`.execute(trx);
      const secondSleep = signal();
      const migrated = run([10, 20], async () => {
        if (sleeps.length < 2) return;
        secondSleep.open();
        await appDone.wait;
      });
      await secondSleep.wait;
      expect(await tableExists(observer, 'half_table')).toBe(false);
      await observer.transaction().execute((other) => sql`lock table items in row exclusive mode nowait`.execute(other));
      expect(await observer.connection().execute((other) => tryJobLock(other, MIGRATION_LOCK_NAME))).toBe(false);
      return { migrated };
    });
    appDone.open();

    expect(await migrated).toEqual(APPLIED);
    expect(await tableExists(db, 'half_table')).toBe(true);
    expect(sleeps).toEqual([10, 20]);
    expect(lines).toEqual([yielded('0002_next', 10), yielded('0002_next', 20)]);
  });

  it('앞의 마이그레이션이 적용된 뒤 물러나면, 앞의 것은 두고 물러난 것만 다시 한다', async () => {
    let firstRuns = 0;
    const first: AppMigration = {
      async up(db) {
        firstRuns += 1;
        await sql`create table first_table (id int)`.execute(db);
      },
    };
    const { db, app, observer, run, lines } = await withItems(first, addNote);
    const appDone = signal();
    const yieldedOnce = signal();
    const { migrated } = await app.transaction().execute(async (trx) => {
      await sql`select count(*) from items`.execute(trx);
      const migrated = run([10], async () => {
        yieldedOnce.open();
        await appDone.wait;
      });
      await yieldedOnce.wait;
      expect(await appliedNames(observer)).toEqual(['0001_items', '0002_next']);
      return { migrated };
    });
    appDone.open();

    expect(await migrated).toEqual({ applied: ['0002_next', '0003_next'] });
    expect(await appliedNames(db)).toEqual(['0001_items', '0002_next', '0003_next']);
    expect(firstRuns).toBe(1);
    expect(lines).toEqual([yielded('0003_next', 10)]);
  });

  it('CONCURRENTLY가 INVALID 인덱스를 남기고 물러나도, 다시 해 유효한 인덱스로 끝난다', async () => {
    const {
      app: olderSnapshot,
      db,
      observer,
      run,
      lines,
    } = await withItems({
      outsideTransaction: true,
      async up(db) {
        await sql`drop index concurrently if exists items_id`.execute(db);
        await sql`create index concurrently items_id on items (id)`.execute(db);
      },
    });
    const yieldedOnce = signal();
    const snapshotClosed = signal();
    const { migrated } = await olderSnapshot
      .transaction()
      .setIsolationLevel('repeatable read')
      .execute(async (trx) => {
        await sql`select 1`.execute(trx);
        const migrated = run([10], async () => {
          yieldedOnce.open();
          await snapshotClosed.wait;
        });
        await yieldedOnce.wait;
        expect(await indexState(observer, 'items_id')).toMatchObject([{ indisvalid: false }]);
        return { migrated };
      });
    snapshotClosed.open();

    expect(await migrated).toEqual(APPLIED);
    expect(await indexState(db, 'items_id')).toMatchObject([{ indisvalid: true }]);
    expect(lines).toEqual([yielded('0002_next', 10)]);
  }, 15_000);

  it('적힌 만큼 다시 해도 얻지 못하면 그 오류로 실패한다', async () => {
    const { app, run, sleeps } = await withItems(addNote);
    await app.transaction().execute(async (trx) => {
      await sql`select count(*) from items`.execute(trx);
      await expect(run([10])).rejects.toMatchObject({ code: '55P03' });
    });
    expect(sleeps).toEqual([10]);
  });

  it('앱이 먼저 기다리기 시작해 서로 기다려도, 앱이 아니라 마이그레이션이 물러난다', async () => {
    const itemsLocked = signal();
    let appIsWaiting = async () => {};
    const { app, observer, run, sleeps } = await withItems({
      async up(db) {
        await sql`alter table items add column note text`.execute(db);
        itemsLocked.open();
        await appIsWaiting();
        await sql`alter table owners add column note text`.execute(db);
      },
    });
    appIsWaiting = () => waitForLockWaiters(observer, 1);
    const appDone = signal();
    const { migrated } = await app.transaction().execute(async (trx) => {
      await sql`select count(*) from owners`.execute(trx);
      const migrated = run([10], async () => {
        appIsWaiting = async () => {};
        await appDone.wait;
      });
      await itemsLocked.wait;
      await sql`select count(*) from items`.execute(trx);
      return { migrated };
    });
    appDone.open();

    expect(await migrated).toEqual(APPLIED);
    expect(sleeps).toEqual([10]);
  });

  it.each(['items', 'owners'])('자동 정리가 %s에 잡는 잠금은 물러나지 않고 0.4초 넘게 기다린다', async (table) => {
    const { app: vacuum, observer, run, sleeps } = await withItems(addNote);
    const { migrated } = await vacuum.transaction().execute(async (trx) => {
      await sql`lock table ${sql.table(table)} in share update exclusive mode`.execute(trx);
      const migrated = run([]);
      await waitForLockWaiters(observer, 1);
      await sql`insert into items values (1)`.execute(observer);
      await Bun.sleep(600);
      return { migrated };
    });

    expect(await migrated).toEqual(APPLIED);
    expect(sleeps).toEqual([]);
  });

  const failingOnce = (code: string, outsideTransaction?: true): AppMigration => {
    let failed = false;
    return {
      outsideTransaction,
      async up(db) {
        if (failed) return;
        failed = true;
        await sql`do $$ begin raise exception 'once' using errcode = ${sql.lit(code)}; end $$`.execute(db);
      },
    };
  };

  it.each([
    { name: '교착', migration: failingOnce('40P01') },
    { name: '트랜잭션 밖의 잠금 시간 초과', migration: failingOnce('55P03', true) },
  ])('다시 한다: $name', async ({ migration }) => {
    const { run, sleeps } = await withItems(migration);
    expect(await run([10])).toEqual(APPLIED);
    expect(sleeps).toEqual([10]);
  });

  it('잠금이 아닌 오류는 다시 하지 않는다', async () => {
    const { run, lines, sleeps } = await withItems(failingOnce('22012'));
    await expect(run([10])).rejects.toMatchObject({ code: '22012' });
    expect({ lines, sleeps }).toEqual({ lines: [], sleeps: [] });
  });

  it('트랜잭션 밖의 마이그레이션은 잠금을 3초까지 기다린다', async () => {
    const seen: string[] = [];
    const { run } = await withItems({
      outsideTransaction: true,
      async up(db) {
        const { rows } = await sql<{ lock_timeout: string }>`show lock_timeout`.execute(db);
        seen.push(...rows.map((row) => row.lock_timeout));
      },
    });
    expect(await run([])).toEqual(APPLIED);
    expect(seen).toEqual(['3s']);
  });

  it('기본으로 1초부터 두 배씩 30초까지, 모두 약 3분을 쉬며 열 번 다시 한다', () => {
    expect(MIGRATION_YIELD_RETRY.waitsMs).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, ...Array(5).fill(30_000)]);
  });
});

describe('0020_drop_tasks_project_id_fkey', () => {
  const connections: Kysely<DatabaseSchema>[] = [];

  afterEach(async () => {
    await Promise.all(connections.splice(0).map((connection) => connection.destroy()));
  });

  async function beforeDrop() {
    const url = await scratchDatabaseUrl();
    const connect = () => {
      const connection = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
      connections.push(connection);
      return connection;
    };
    const [db, app, observer] = [connect(), connect(), connect()];
    await migrate(db, { provider: await migrationsThrough('0019_validate_tasks_own_project') });
    const provider = await migrationsThrough('0020_drop_tasks_project_id_fkey');
    return { db, app, observer, drop: (options: Partial<MigrateOptions> = {}) => migrate(db, { provider, ...options }) };
  }

  const DROPPED = { applied: ['0020_drop_tasks_project_id_fkey'] };

  it('프로젝트 만들기처럼 projects를 읽은 뒤 쓰는 트랜잭션과 겹치면, 그 쓰기를 먼저 보내고 적용한다 (T338)', async () => {
    const { db, app, observer, drop } = await beforeDrop();

    const { run } = await app.transaction().execute(async (trx) => {
      await sql`select count(*) from projects`.execute(trx);
      const run = drop();
      await waitForLockWaiters(observer, 1);
      await sql`update projects set name = name`.execute(trx);
      return { run };
    });

    expect(await run).toEqual(DROPPED);
    const { rows } = await sql<{ lock_timeout: string }>`show lock_timeout`.execute(db);
    expect(rows).toEqual([{ lock_timeout: '3s' }]);
  });

  it('스냅샷처럼 tasks 다음에 projects를 읽는 트랜잭션과 겹치면, tasks를 기다리는 동안 projects의 읽기를 막지 않는다 (T338)', async () => {
    const { app, observer, drop } = await beforeDrop();

    const { run } = await app.transaction().execute(async (trx) => {
      await sql`select count(*) from tasks`.execute(trx);
      const run = drop().catch((error: unknown) => error);
      await waitForLockWaiters(observer, 1);
      await sql`lock table projects in access share mode nowait`.execute(trx);
      return { run };
    });

    await run;
  });

  it('계정 삭제처럼 projects 다음에 tasks를 쓰는 트랜잭션과 서로 기다리면, 앱이 아니라 마이그레이션이 물러나고 다시 해 적용된다 (T338, T342)', async () => {
    const { app, observer, drop } = await beforeDrop();

    const { lines, logger } = recordingLogger();
    const appDone = signal();
    const { run } = await app.transaction().execute(async (trx) => {
      await sql`update projects set name = name`.execute(trx);
      const run = drop({ logger, yieldRetry: { waitsMs: [1_000], sleep: () => appDone.wait } });
      await waitForLockWaiters(observer, 1);
      await sql`update tasks set title = title`.execute(trx);
      return { run };
    });
    appDone.open();

    expect(await run).toEqual(DROPPED);
    expect(lines).toEqual([yielded('0020_drop_tasks_project_id_fkey', 1_000)]);
  });

  it.each(['tasks', 'projects'])(
    '자동 정리가 %s에 잡는 잠금은 앱의 쓰기를 막지 않고 0.4초 넘게도 기다린다 (T338)',
    async (table) => {
      const { app: vacuum, observer, drop } = await beforeDrop();

      const { run } = await vacuum.transaction().execute(async (trx) => {
        await sql`lock table ${sql.table(table)} in share update exclusive mode`.execute(trx);
        const run = drop();
        await waitForLockWaiters(observer, 1);
        await sql`update tasks set title = title`.execute(observer);
        await sql`update projects set name = name`.execute(observer);
        await Bun.sleep(600);
        return { run };
      });

      expect(await run).toEqual(DROPPED);
    },
  );
});

describe('역할을 만드는 마이그레이션', () => {
  it('역할이 이미 있는 서버의 다른 DB에도 모든 마이그레이션을 적용한다', async () => {
    const databases = [await migrationDatabase(), await migrationDatabase()];
    try {
      for (const db of databases) expect(await migrate(db)).toEqual({ applied: await allMigrationNames() });
    } finally {
      await Promise.all(databases.map((db) => db.destroy()));
    }
  });

  it('슈퍼유저가 아니고 CREATEROLE만 있는 소유자가, 남의 표가 있는 DB에도 모든 마이그레이션을 적용한다', async () => {
    const master = `tooday_master_${crypto.randomUUID().replaceAll('-', '')}`;
    const url = new URL(await scratchDatabaseUrl());
    const name = url.pathname.slice(1);
    const password = pg.escapeLiteral(decodeURIComponent(url.password));
    const others = createPostgresMigrationDatabase({ url: url.toString(), timeouts: TIMEOUTS, logger: silentLogger });
    await sql`create table others_table (id int)`.execute(others).finally(() => others.destroy());
    const alreadyMigrated = await migrationDatabase();
    await migrate(alreadyMigrated).finally(() => alreadyMigrated.destroy());
    await withAdmin(async (client) => {
      await client.query(`create role ${master} login createrole password ${password}`);
      scratchRoles.push(master);
      await client.query(`grant tooday_audit_retention to ${master} with admin true, inherit false, set false`);
      await client.query(`alter database ${name} owner to ${master}`);
    });
    url.username = master;
    const db = createPostgresMigrationDatabase({ url: url.toString(), timeouts: TIMEOUTS, logger: silentLogger });
    try {
      expect(await migrate(db)).toEqual({ applied: await allMigrationNames() });
    } finally {
      await db.destroy();
    }
  });
});

describe('0022_drop_tasks_project_status_index', () => {
  const DROPPED = { applied: ['0022_drop_tasks_project_status_index'] };

  it('지운 뒤 이력에 적지 못하고 끝났어도, 다시 돌리면 이어서 끝난다 (T357)', async () => {
    const db = await migrationDatabase();
    try {
      await migrate(db, { provider: await migrationsThrough('0021_tasks_project_count_index') });
      await sql`drop index tasks_user_id_project_id_status`.execute(db);

      expect(await migrate(db, { provider: await migrationsThrough('0022_drop_tasks_project_status_index') })).toEqual(DROPPED);
    } finally {
      await db.destroy();
    }
  });
});

const MIGRATIONS = Object.entries(await new StaticMigrationProvider().getMigrations());

describe('마이그레이션은 인덱스를 만들거나 지우며 앱의 쓰기를 막지 않는다 (T373)', () => {
  const lockTablesForWrite = async (trx: Kysely<DatabaseSchema>, wait: 'nowait' | '') => {
    const { rows } = await sql<{ tables: string }>`
      select string_agg(quote_ident(tablename), ', ') as tables from pg_tables
      where schemaname = 'public' and tablename not like 'kysely%'
    `.execute(trx);
    await sql.raw(`lock table ${rows[0]?.tables} in row exclusive mode ${wait}`).execute(trx);
  };

  const waitsForLock = async (db: Kysely<DatabaseSchema>) => {
    const { rows } = await sql`
      select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'
    `.execute(db);
    return rows.length > 0;
  };

  const outsideTransaction = MIGRATIONS.flatMap(([name, migration], index) =>
    migration.outsideTransaction ? [{ name, previous: MIGRATIONS[index - 1]?.[0] ?? '' }] : [],
  );

  it.each(outsideTransaction)('트랜잭션 밖에서 끝날 때까지 앱의 쓰기를 막지 않는다: $name', async ({ name, previous }) => {
    const url = await scratchDatabaseUrl();
    const db = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
    const app = createPostgresDatabase({
      url,
      poolSize: 3,
      timeouts: { ...TIMEOUTS, queryResponseTimeoutMs: 10_000 },
      logger: silentLogger,
    });

    const startWriting = async (wait: 'nowait' | '') => {
      const trx = await app.startTransaction().execute();
      try {
        await lockTablesForWrite(trx, wait);
        return trx;
      } catch (error) {
        await trx.rollback().execute();
        throw error;
      }
    };

    const migrateWhileWriting = async () => {
      const provider = await migrationsThrough(name);
      let writing = await startWriting('');
      let settled = false;
      const run = migrate(db, { provider }).finally(() => {
        settled = true;
      });
      try {
        while (!settled) {
          if (!(await waitsForLock(app))) continue;
          const next = await startWriting('nowait');
          await writing.commit().execute();
          writing = next;
        }
      } finally {
        await writing.rollback().execute();
        await Promise.allSettled([run]);
      }
      expect(await run).toEqual({ applied: [name] });
    };

    try {
      await migrate(db, { provider: await migrationsThrough(previous) });
      await migrateWhileWriting();
      await sql`delete from kysely_migration where name = ${name}`.execute(db);
      await migrateWhileWriting();
    } finally {
      await Promise.all([db.destroy(), app.destroy()]);
    }
  });

  it('0010부터 트랜잭션 안에서는 이미 있던 표의 인덱스를 만들거나 지우거나 다시 만들지 않는다', async () => {
    const db = await migrationDatabase();
    const indexFilesByTable = async () => {
      const { rows } = await sql<{ table: number; files: string }>`
        select pg_class.oid as table, coalesce(string_agg(file::text, ',' order by file), '') as files
        from pg_class left join pg_index on indrelid = pg_class.oid
          cross join lateral pg_relation_filenode(indexrelid) as file
        where relnamespace = 'public'::regnamespace and relkind = 'r' group by pg_class.oid
      `.execute(db);
      return new Map(rows.map(({ table, files }) => [table, files]));
    };
    try {
      const blocking: string[] = [];
      for (const [name, { outsideTransaction }] of MIGRATIONS) {
        const before = await indexFilesByTable();
        await migrate(db, { provider: await migrationsThrough(name) });
        const changed = [...(await indexFilesByTable())].some(
          ([table, files]) => before.has(table) && before.get(table) !== files,
        );
        if (name >= '0010' && !outsideTransaction && changed) blocking.push(name);
      }
      expect(blocking).toEqual([]);
    } finally {
      await db.destroy();
    }
  }, 15_000);
});

async function schemaOf(db: Kysely<DatabaseSchema>): Promise<string[]> {
  const { rows } = await sql<{ line: string }>`
    with tables as (
      select oid, relname, relacl, relowner from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r' and relname not like 'kysely%'
    )
    select format('column %s.%s %s %s %s %s', relname, attname, format_type(atttypid, atttypmod), attcollation::regcollation,
      case when attnotnull then 'not null' end, pg_get_expr(adbin, adrelid)) as line
    from tables join pg_attribute on attrelid = oid and attnum > 0 and not attisdropped
      left join pg_attrdef on adrelid = attrelid and adnum = attnum
    union all
    select format('index %s valid=%s', pg_get_indexdef(indexrelid), indisvalid)
    from tables join pg_index on indrelid = oid
    union all
    select format('constraint %s.%s %s', relname, conname, replace(pg_get_constraintdef(c.oid), ' NOT VALID', ''))
    from tables t join pg_constraint c on conrelid = t.oid
    union all
    select format('grant %s on %s to %s', privilege_type, relname, grantee::regrole)
    from tables cross join aclexplode(coalesce(relacl, acldefault('r', relowner)))
    union all
    select format('grant %s on schema to %s', privilege_type, grantee::regrole)
    from pg_namespace cross join aclexplode(nspacl) where nspname = 'public'
    union all
    select format('grant %s on %s to %s', privilege_type, oid::regprocedure, grantee::regrole)
    from pg_proc cross join aclexplode(coalesce(proacl, acldefault('f', proowner)))
    where pronamespace = 'public'::regnamespace
    union all
    select format('function %s owner=%s', pg_get_functiondef(oid), proowner::regrole)
    from pg_proc where pronamespace = 'public'::regnamespace
    order by line
  `.execute(db);
  return rows.map((row) => row.line);
}

it('마이그레이션마다 down이 있고, 자기 up 앞의 스키마로 되돌린다 (T373)', async () => {
  const db = await migrationDatabase();
  try {
    const steps: { name: string; migration: AppMigration; before: string[] }[] = [];
    for (const [name, migration] of MIGRATIONS) {
      steps.push({ name, migration, before: await schemaOf(db) });
      expect(await migrate(db, { provider: await migrationsThrough(name) })).toEqual({ applied: [name] });
    }

    for (const { name, migration, before } of steps.reverse()) {
      const { down, outsideTransaction } = migration;
      if (!down) throw new Error(`${name}에 down이 없다`);
      await (outsideTransaction ? down(db) : db.transaction().execute(down));
      expect(await schemaOf(db), `${name}의 down`).toEqual(before);
    }
  } finally {
    await db.destroy();
  }
}, 15_000);
