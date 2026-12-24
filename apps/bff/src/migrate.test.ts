import { describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import pg from 'pg';
import { ensureAppLogin } from '#bff/platform/db/app-login';
import { APP_LOGINS } from '#bff/platform/db/app-login-accounts';
import { migrateToLatest } from '#bff/platform/db/migrate';
import { StaticMigrationProvider } from '#bff/platform/db/migrations';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import { ownerDatabase, pgTestUrl, waitForLockWaiters } from '#bff/platform/db/testing';
import { LOG_FORMAT_INVALID } from '#bff/platform/log-format';
import { NODE_ENV_INVALID } from '#bff/platform/node-env';
import { silentLogger } from '#bff/platform/testing';

async function runMigrate(env: Record<string, string>) {
  const { DATABASE_URL: _url, APP_DATABASE_URL: _appUrl, BFF_LOG_FORMAT: _format, ...base } = process.env;
  const child = Bun.spawn(['bun', 'src/migrate.ts'], {
    cwd: `${import.meta.dir}/..`,
    env: { ...base, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, lines: `${stdout}${stderr}`.split('\n').filter(Boolean) };
}

describe('마이그레이션 진입점 — DB에 닿지 않을 때', () => {
  it('실패와 오류 message를 한 줄 남기고 1로 끝난다', async () => {
    const { exitCode, lines } = await runMigrate({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday',
    });

    expect(exitCode).toBe(1);
    expect(lines).toEqual(['[error] migrations_failed message=connect ECONNREFUSED 127.0.0.1:1']);
  });
});

describe('마이그레이션 진입점 — 로거를 만든 뒤 설정 오류', () => {
  it('프로덕션에서 DATABASE_URL이 없으면 process_fatal_error 한 줄을 남기고 1로 끝난다', async () => {
    const { exitCode, lines } = await runMigrate({ NODE_ENV: 'production' });

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: 'DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다).',
    });
  });
});

describe('마이그레이션 진입점 — 앱의 로그인 계정 (T253)', () => {
  it('프로덕션에서 APP_DATABASE_URL이 없으면 DB에 붙기 전에 1로 끝난다', async () => {
    const { exitCode, lines } = await runMigrate({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday',
    });

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: 'APP_DATABASE_URL은 프로덕션에서 필수다 (마이그레이션이 앱의 로그인 계정을 만든다).',
    });
  });

  it('마이그레이션 뒤에 계정을 만들고 이름만 남기며, 앱은 그 주소로 붙는다', async () => {
    const db = await ownerDatabase();
    const user = `tooday_job_${crypto.randomUUID().replaceAll('-', '')}`;
    const appUrl = new URL(pgTestUrl);
    appUrl.username = user;
    appUrl.password = crypto.randomUUID();
    const { rows } = await sql<{ max_connections: string }>`show max_connections`.execute(db);
    const maxConnections = Number(rows[0]?.max_connections);
    try {
      const { exitCode, lines } = await runMigrate({
        NODE_ENV: 'production',
        DATABASE_URL: pgTestUrl,
        APP_DATABASE_URL: appUrl.toString(),
      });

      expect(exitCode).toBe(0);
      expect(lines.map((line) => JSON.parse(line))).toEqual([
        expect.objectContaining({ level: 'info', message: 'migrations_applied', applied: [] }),
        expect.objectContaining({ level: 'info', message: 'app_login_ready', user, connectionLimit: 150, maxConnections }),
      ]);
      expect(lines.filter((line) => line.includes(appUrl.password))).toEqual([]);

      const client = new pg.Client({ connectionString: appUrl.toString() });
      await client.connect();
      try {
        expect((await client.query('select current_user as name')).rows).toEqual([{ name: user }]);
      } finally {
        await client.end();
      }
    } finally {
      await sql`drop role if exists ${sql.id(user)}`.execute(db);
    }
  });

  it.each([-1, 200])('쓰지 않는 계정은 연결 한도만 맞추고 막힌 로그인은 열지 않는다: 전에는 %d', async (before) => {
    const db = await ownerDatabase();
    const appUrl = new URL(pgTestUrl);
    appUrl.username = APP_LOGINS[0];
    await sql`create role ${sql.id(APP_LOGINS[1])} nologin connection limit ${sql.lit(before)}`.execute(db);
    try {
      const { exitCode } = await runMigrate({
        NODE_ENV: 'test',
        DATABASE_URL: pgTestUrl,
        APP_DATABASE_URL: appUrl.toString(),
      });

      expect(exitCode).toBe(0);
      const { rows } = await sql`
        select rolname, rolconnlimit, rolcanlogin from pg_roles where rolname in (${sql.join(APP_LOGINS)}) order by rolname
      `.execute(db);
      expect(rows).toEqual([
        { rolname: APP_LOGINS[0], rolconnlimit: 150, rolcanlogin: true },
        { rolname: APP_LOGINS[1], rolconnlimit: 150, rolcanlogin: false },
      ]);
    } finally {
      for (const user of APP_LOGINS) await sql`drop role if exists ${sql.id(user)}`.execute(db);
    }
  });

  it('한도가 이미 맞는 계정은 건드리지 않아, 그 계정이 자기 변경을 쥐고 있어도 끝난다', async () => {
    const db = await ownerDatabase();
    const [used, unused] = APP_LOGINS;
    const appUrl = new URL(pgTestUrl);
    appUrl.username = used;
    const unusedUrl = new URL(pgTestUrl);
    unusedUrl.username = unused;
    await ensureAppLogin(db, { user: unused, password: decodeURIComponent(unusedUrl.password) });
    const holder = new pg.Client({ connectionString: unusedUrl.toString() });
    try {
      await holder.connect();
      await holder.query('begin');
      await holder.query(`alter role ${unused} password 'held'`);

      const { exitCode } = await runMigrate({
        NODE_ENV: 'test',
        DATABASE_URL: pgTestUrl,
        APP_DATABASE_URL: appUrl.toString(),
      });

      expect(exitCode).toBe(0);
    } finally {
      await holder.end();
      for (const user of APP_LOGINS) {
        await sql`select pg_terminate_backend(pid, 5000) from pg_stat_activity where usename = ${user}`.execute(db);
        await sql`drop role if exists ${sql.id(user)}`.execute(db);
      }
    }
  });

  it('넓은 계정이면 migrations_failed를 남기고 1로 끝난다', async () => {
    const db = await ownerDatabase();
    const user = `tooday_wide_${crypto.randomUUID().replaceAll('-', '')}`;
    const appUrl = new URL(pgTestUrl);
    appUrl.username = user;
    await sql`create role ${sql.id(user)} createdb`.execute(db);
    try {
      const { exitCode, lines } = await runMigrate({
        NODE_ENV: 'test',
        DATABASE_URL: pgTestUrl,
        APP_DATABASE_URL: appUrl.toString(),
      });

      expect(exitCode).toBe(1);
      expect(lines).toEqual([
        '[info] migrations_applied applied=[]',
        `[error] migrations_failed message=앱의 로그인 계정(${user})은 역할 tooday_app에만 속하고 다른 권한이나 소유가 없어야 한다`,
      ]);
    } finally {
      await sql`drop role if exists ${sql.id(user)}`.execute(db);
    }
  });
});

describe('마이그레이션 진입점 — 앱에 물러날 때 (T342)', () => {
  it('물러난 마이그레이션의 이름과 다시 할 때까지의 시간을 남기고, 다시 해 0으로 끝난다', async () => {
    const owner = await ownerDatabase();
    const name = `tooday_job_${crypto.randomUUID().replaceAll('-', '')}`;
    await sql`create database ${sql.id(name)}`.execute(owner);
    const url = new URL(pgTestUrl);
    url.pathname = `/${name}`;
    const connect = () =>
      createPostgresMigrationDatabase({
        url: url.toString(),
        timeouts: { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 },
        logger: silentLogger,
      });
    const [app, observer] = [connect(), connect()];
    try {
      const all = Object.entries(await new StaticMigrationProvider().getMigrations());
      const last = '0020_drop_tasks_project_id_fkey';
      const beforeLast = Object.fromEntries(all.filter(([migration]) => migration < last));
      await migrateToLatest(app, { logger: silentLogger, provider: { getMigrations: async () => beforeLast } });

      const { job } = await app.transaction().execute(async (trx) => {
        await sql`select count(*) from tasks`.execute(trx);
        const job = runMigrate({ NODE_ENV: 'test', DATABASE_URL: url.toString() });
        await waitForLockWaiters(observer, 1);
        await Bun.sleep(600);
        return { job };
      });

      const { exitCode, lines } = await job;
      expect(exitCode).toBe(0);
      expect(lines[0]).toBe(
        `[warn] migration_yielded migration=${last} code=55P03 message=canceling statement due to lock timeout retryInMs=1000`,
      );
      expect(lines.at(-1)).toStartWith(`[info] migrations_applied applied=["${last}"`);
    } finally {
      await Promise.all([app.destroy(), observer.destroy()]);
      await sql`drop database ${sql.id(name)} with (force)`.execute(owner);
    }
  }, 15_000);
});

describe('마이그레이션 진입점 — 로그 형식', () => {
  it('BFF_LOG_FORMAT이 프로덕션 기본(JSON)보다 앞선다', async () => {
    const { exitCode, lines } = await runMigrate({ NODE_ENV: 'production', BFF_LOG_FORMAT: 'pretty' });

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith(
      '[error] process_fatal_error origin=unhandledRejection message=DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다). stack=ConfigError:',
    );
  });
});

describe('마이그레이션 진입점 — 규칙 밖 NODE_ENV (T202)', () => {
  it.each([
    [{ NODE_ENV: 'production\n' }],
    [{ NODE_ENV: 'production\n', DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday' }],
  ])('%o는 DB에 붙기 전에 process_fatal_error 한 줄(JSON)을 남기고 1로 끝난다', async (env) => {
    const { exitCode, lines } = await runMigrate(env);

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: NODE_ENV_INVALID,
    });
  });
});

describe('마이그레이션 진입점 — 규칙 밖 BFF_LOG_FORMAT (T205)', () => {
  it.each([
    [{ NODE_ENV: 'test', BFF_LOG_FORMAT: 'JSON' }],
    [{ NODE_ENV: 'production', DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:1/tooday', BFF_LOG_FORMAT: 'json\n' }],
  ])('%o는 DB에 붙기 전에 process_fatal_error 한 줄(JSON)을 남기고 1로 끝난다', async (env) => {
    const { exitCode, lines } = await runMigrate(env);

    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      level: 'error',
      message: 'process_fatal_error',
      field_message: LOG_FORMAT_INVALID,
    });
  });
});
