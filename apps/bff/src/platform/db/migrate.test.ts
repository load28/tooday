import { afterAll, describe, expect, it } from 'bun:test';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import pg from 'pg';
import { tryJobLock } from '#bff/platform/db/job-lock';
import { MIGRATION_LOCK_NAME, MIGRATION_LOCK_WAIT, type MigrationLockWait, migrateToLatest } from '#bff/platform/db/migrate';
import { type AppMigration, StaticMigrationProvider } from '#bff/platform/db/migrations';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { pgTestUrl } from '#bff/platform/db/testing';
import { silentLogger } from '#bff/platform/testing';

const TIMEOUTS = { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 };

const scratchNames: string[] = [];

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
  scratchNames.push(name);
  const url = new URL(pgTestUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

afterAll(async () => {
  await withAdmin(async (client) => {
    for (const name of scratchNames) {
      await client.query(`drop database if exists ${pg.escapeIdentifier(name)} with (force)`);
    }
  });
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
      const run = migrateToLatest(db, {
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
      const { applied } = await migrateToLatest(db, {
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

      const firstRun = migrateToLatest(first, { provider: migrations });
      await firstBeforeIndex.wait;
      const secondRun = migrateToLatest(second, { provider: migrations, lockWait: secondLockWait });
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
        const run = migrateToLatest(db, {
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

describe('0010_tasks_user_id_position', () => {
  it('CONCURRENTLY 실패로 남은 INVALID 인덱스가 있어도 지우고 다시 만들어 유효한 인덱스로 끝난다', async () => {
    const db = await migrationDatabase();
    try {
      await migrateToLatest(db, { provider: await migrationsThrough('0009_drop_task_completed_at') });
      await sql`
        insert into users (id, email, name, password_hash) values (gen_random_uuid(), 'a@example.com', 'a', 'x')
      `.execute(db);
      await sql`
        insert into tasks (id, user_id, title, date, start_at, duration_min, status, position)
        select gen_random_uuid(), id, 't', '2026-01-01', '09:00', 30, 'todo', 'a0' from users cross join generate_series(1, 2)
      `.execute(db);
      await expect(
        sql`create unique index concurrently tasks_user_id_position on tasks (user_id, position)`.execute(db),
      ).rejects.toThrow();

      const { applied } = await migrateToLatest(db, { provider: await migrationsThrough('0010_tasks_user_id_position') });

      expect(applied).toEqual(['0010_tasks_user_id_position']);
      expect(await indexState(db, 'tasks_user_id_position')).toEqual([
        {
          indisvalid: true,
          indisunique: false,
          definition: 'CREATE INDEX tasks_user_id_position ON public.tasks USING btree (user_id, "position")',
        },
      ]);
    } finally {
      await db.destroy();
    }
  });

  it('tasks 쓰기를 막지 않도록 CREATE INDEX CONCURRENTLY로 만든다', async () => {
    const url = await scratchDatabaseUrl();
    const db = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
    const observer = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
    const olderSnapshot = new pg.Client({ connectionString: url });
    try {
      await migrateToLatest(db, { provider: await migrationsThrough('0009_drop_task_completed_at') });
      await olderSnapshot.connect();
      await olderSnapshot.query('begin isolation level repeatable read');
      await olderSnapshot.query('select 1');

      const through0010 = await migrationsThrough('0010_tasks_user_id_position');
      let settled = false;
      const run = migrateToLatest(db, { provider: through0010 }).finally(() => {
        settled = true;
      });
      let command: string | undefined;
      while (!settled && command === undefined) {
        const { rows } = await sql<{ command: string }>`
          select command from pg_stat_progress_create_index where relid = 'tasks'::regclass
        `.execute(observer);
        command = rows[0]?.command;
        if (command === undefined) await Bun.sleep(10);
      }
      await olderSnapshot.query('commit');

      expect(command).toBe('CREATE INDEX CONCURRENTLY');
      expect(await run).toEqual({ applied: ['0010_tasks_user_id_position'] });
    } finally {
      await olderSnapshot.end();
      await Promise.all([db.destroy(), observer.destroy()]);
    }
  });
});

describe('0012_app_role', () => {
  it('앱 역할이 이미 있는 서버의 다른 DB에도 모든 마이그레이션을 적용한다', async () => {
    const databases = [await migrationDatabase(), await migrationDatabase()];
    try {
      for (const db of databases) expect(await migrateToLatest(db)).toEqual({ applied: await allMigrationNames() });
    } finally {
      await Promise.all(databases.map((db) => db.destroy()));
    }
  });

  it('슈퍼유저가 아니고 CREATEROLE만 있는 소유자가 모든 마이그레이션을 적용한다', async () => {
    const master = `tooday_master_${crypto.randomUUID().replaceAll('-', '')}`;
    const url = new URL(await scratchDatabaseUrl());
    const name = url.pathname.slice(1);
    const password = pg.escapeLiteral(decodeURIComponent(url.password));
    const creator = await migrationDatabase();
    await migrateToLatest(creator).finally(() => creator.destroy());
    await withAdmin(async (client) => {
      await client.query(`create role ${master} login createrole password ${password}`);
      await client.query(`grant tooday_audit_retention to ${master} with admin true, inherit false, set false`);
      await client.query(`alter database ${name} owner to ${master}`);
    });
    url.username = master;
    const db = createPostgresMigrationDatabase({ url: url.toString(), timeouts: TIMEOUTS, logger: silentLogger });
    try {
      expect(await migrateToLatest(db)).toEqual({ applied: await allMigrationNames() });
    } finally {
      await db.destroy();
      await withAdmin(async (client) => {
        await client.query(`drop database ${name} with (force)`);
        await client.query(`drop role ${master}`);
      });
    }
  });
});
