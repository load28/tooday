import { afterAll, describe, expect, it } from 'bun:test';
import type { Kysely } from 'kysely';
import { sql } from 'kysely';
import pg from 'pg';
import { migrateToLatest } from '#bff/platform/db/migrate';
import { type AppMigration, StaticMigrationProvider } from '#bff/platform/db/migrations';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { pgTestUrl } from '#bff/platform/db/testing';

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
  return createPostgresMigrationDatabase({ url: await scratchDatabaseUrl(), timeouts: TIMEOUTS });
}

async function tableExists(db: Kysely<DatabaseSchema>, table: string): Promise<boolean> {
  const { rows } = await sql<{ name: string | null }>`select to_regclass(${table})::text as name`.execute(db);
  return rows[0]?.name !== null;
}

async function appliedNames(db: Kysely<DatabaseSchema>): Promise<string[]> {
  const { rows } = await sql<{ name: string }>`select name from kysely_migration order by name`.execute(db);
  return rows.map((row) => row.name);
}

describe('migrateToLatest', () => {
  it('마이그레이션마다 자기 트랜잭션에서 돌아, 실패한 것만 되돌리고 앞서 성공한 것은 남긴다', async () => {
    const db = await migrationDatabase();
    try {
      const run = migrateToLatest(
        db,
        provider({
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
      );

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
      const { applied } = await migrateToLatest(
        db,
        provider({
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
      );

      expect(applied).toEqual(['0001_table', '0002_index']);
      expect(await tableExists(db, 'items_id')).toBe(true);
    } finally {
      await db.destroy();
    }
  });

  it('동시에 실행해도 한 실행기가 끝까지 적용하고, 기다린 실행기는 아무것도 적용하지 않는다', async () => {
    const url = await scratchDatabaseUrl();
    const first = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS });
    const second = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS });
    const observer = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS });
    try {
      let started!: () => void;
      const firstStarted = new Promise<void>((resolve) => {
        started = resolve;
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const migrations = provider({
        '0001_waits': {
          async up(db) {
            await sql`create table waits (id int)`.execute(db);
            started();
            await gate;
          },
        },
        '0002_after': {
          async up(db) {
            await sql`create table after_table (id int)`.execute(db);
          },
        },
      });

      const firstRun = migrateToLatest(first, migrations);
      await firstStarted;
      const secondRun = migrateToLatest(second, migrations);
      for (;;) {
        const { rows } = await sql<{ waiting: number }>`
          select count(*)::int as waiting from pg_locks
          where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())
        `.execute(observer);
        if (rows[0]?.waiting === 1) break;
        await Bun.sleep(10);
      }
      release();

      expect(await firstRun).toEqual({ applied: ['0001_waits', '0002_after'] });
      expect(await secondRun).toEqual({ applied: [] });
      expect(await appliedNames(observer)).toEqual(['0001_waits', '0002_after']);
    } finally {
      await Promise.all([first.destroy(), second.destroy(), observer.destroy()]);
    }
  });
});

describe('0010_tasks_user_id_position', () => {
  it('CONCURRENTLY 실패로 남은 INVALID 인덱스가 있어도 지우고 다시 만들어 유효한 인덱스로 끝난다', async () => {
    const db = await migrationDatabase();
    try {
      const all = await new StaticMigrationProvider().getMigrations();
      const before = Object.fromEntries(Object.entries(all).filter(([name]) => name < '0010'));
      await migrateToLatest(db, provider(before));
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

      const { applied } = await migrateToLatest(db, provider(all));

      expect(applied).toEqual(['0010_tasks_user_id_position']);
      const { rows } = await sql<{ indisvalid: boolean; indisunique: boolean; definition: string }>`
        select i.indisvalid, i.indisunique, pg_get_indexdef(i.indexrelid) as definition
        from pg_index i where i.indexrelid = 'tasks_user_id_position'::regclass
      `.execute(db);
      expect(rows).toEqual([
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
});
