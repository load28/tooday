import { beforeAll, describe, expect, it } from 'bun:test';
import { type Kysely, sql } from 'kysely';
import { loadConfig } from '#bff/platform/config';
import { releaseJobLock, tryJobLock } from '#bff/platform/db/job-lock';
import { MIGRATION_LOCK_NAME, pendingMigrations } from '#bff/platform/db/migrate';
import { buildPoolConfig, createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { pgTestUrl, testDatabase } from '#bff/platform/db/testing';
import { rejectionOf } from '#bff/platform/testing';

describe('buildPoolConfig — DB 풀 가드', () => {
  it('statement·idle in transaction·connect 타임아웃을 풀 설정에 싣는다', () => {
    const config = loadConfig({});
    expect(buildPoolConfig({ url: 'postgres://x/y', poolSize: 10, timeouts: config.pgTimeouts })).toEqual({
      connectionString: 'postgres://x/y',
      max: 10,
      statement_timeout: 10_000,
      idle_in_transaction_session_timeout: 10_000,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      maxLifetimeSeconds: 1_800,
      options: '-c tcp_keepalives_idle=30 -c tcp_keepalives_interval=10 -c tcp_keepalives_count=3 -c tcp_user_timeout=60000',
    });
  });
});

async function runnerIsSleeping(db: Kysely<DatabaseSchema>, pid: number): Promise<boolean> {
  const { rows } = await sql<{ n: number }>`
    select count(*)::int as n from pg_stat_activity where pid = ${pid} and state = 'active' and query = 'select pg_sleep(30)'
  `.execute(db);
  return rows[0]?.n === 1;
}

async function backendExists(db: Kysely<DatabaseSchema>, pid: number): Promise<boolean> {
  const { rows } = await sql<{ n: number }>`select count(*)::int as n from pg_stat_activity where pid = ${pid}`.execute(db);
  return rows[0]?.n === 1;
}

async function canTakeMigrationLock(db: Kysely<DatabaseSchema>): Promise<boolean> {
  return db.connection().execute(async (conn) => {
    if (!(await tryJobLock(conn, MIGRATION_LOCK_NAME))) return false;
    await releaseJobLock(conn, MIGRATION_LOCK_NAME);
    return true;
  });
}

const EXPECTED_DEAD_CLIENT_SETTINGS = {
  tcp_keepalives_idle: '30',
  tcp_keepalives_interval: '10',
  tcp_keepalives_count: '3',
  tcp_user_timeout: '60000',
};

/** 서버가 이 세션의 소켓에 건 끊김 감지 값 — TCP 연결에서만 읽힌다(유닉스 소켓은 0). */
async function showDeadClientSettings(db: Kysely<DatabaseSchema>): Promise<Record<string, string>> {
  const { rows } = await sql<{ name: string; setting: string }>`
    select name, setting from pg_settings where name in (${sql.join(Object.keys(EXPECTED_DEAD_CLIENT_SETTINGS))})
  `.execute(db);
  return Object.fromEntries(rows.map((row) => [row.name, row.setting]));
}

async function showClientConnectionCheckInterval(db: Kysely<DatabaseSchema>): Promise<string | undefined> {
  const shown = await sql<{ client_connection_check_interval: string }>`show client_connection_check_interval`.execute(db);
  return shown.rows[0]?.client_connection_check_interval;
}

// 서버가 세션 파라미터로 타임아웃을 강제하는지 실제 PostgreSQL에서 확인
describe('createPostgresDatabase (통합 — PostgreSQL)', () => {
  // 테스트 DB가 없으면 만들어 둔다
  beforeAll(() => testDatabase().then(() => {}));

  it('세션에 타임아웃이 적용되고 긴 문장은 statement_timeout으로 끊긴다', async () => {
    const db = createPostgresDatabase({
      url: pgTestUrl,
      poolSize: 1,
      timeouts: { statementTimeoutMs: 200, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 },
    });
    try {
      const shown = await sql<{ statement_timeout: string }>`show statement_timeout`.execute(db);
      expect(shown.rows[0]?.statement_timeout).toBe('200ms');
      const lock = await sql<{ lock_timeout: string }>`show lock_timeout`.execute(db);
      expect(lock.rows[0]?.lock_timeout).toBe('0');
      expect(await showClientConnectionCheckInterval(db)).toBe('0');
      expect(await rejectionOf(sql`select pg_sleep(1)`.execute(db))).toMatchObject({
        code: '57014',
        message: 'canceling statement due to statement timeout',
      });
    } finally {
      await db.destroy();
    }
  });

  it('마이그레이션 전용 연결은 statement_timeout이 0(무제한)이다', async () => {
    const db = createPostgresMigrationDatabase({
      url: pgTestUrl,
      timeouts: { statementTimeoutMs: 200, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 },
    });
    try {
      const shown = await sql<{ statement_timeout: string }>`show statement_timeout`.execute(db);
      expect(shown.rows[0]?.statement_timeout).toBe('0');
      expect(await showClientConnectionCheckInterval(db)).toBe('1s');
    } finally {
      await db.destroy();
    }
  });

  it('요청 풀과 마이그레이션 연결 모두 사라진 클라이언트를 약 60초 뒤 끊도록 서버 소켓에 상한을 건다', async () => {
    const timeouts = { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 };
    const app = createPostgresDatabase({ url: pgTestUrl, poolSize: 1, timeouts });
    const migration = createPostgresMigrationDatabase({ url: pgTestUrl, timeouts });
    try {
      expect(await showDeadClientSettings(app)).toEqual(EXPECTED_DEAD_CLIENT_SETTINGS);
      expect(await showDeadClientSettings(migration)).toEqual(EXPECTED_DEAD_CLIENT_SETTINGS);
    } finally {
      await Promise.all([app.destroy(), migration.destroy()]);
    }
  });

  it('마이그레이션 전용 연결은 다른 트랜잭션이 쥔 잠금을 lock_timeout까지만 기다린다', async () => {
    const db = await testDatabase();
    const migration = createPostgresMigrationDatabase({
      url: pgTestUrl,
      timeouts: { statementTimeoutMs: 200, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 },
    });
    try {
      const shown = await sql<{ lock_timeout: string }>`show lock_timeout`.execute(migration);
      expect(shown.rows[0]?.lock_timeout).toBe('3s');
      await db.transaction().execute(async (trx) => {
        await sql`select 1 from tasks`.execute(trx);
        const exclusive = migration.transaction().execute((ddl) => sql`lock table tasks in access exclusive mode`.execute(ddl));
        expect(await rejectionOf(exclusive)).toMatchObject({ code: '55P03' });
      });
    } finally {
      await migration.destroy();
    }
  }, 10_000);

  it('마이그레이션 실행기가 문장 도중 죽으면 서버가 그 세션을 끝내 마이그레이션 잠금을 푼다', async () => {
    const db = await testDatabase();
    const runner = Bun.spawn(
      [
        'bun',
        '-e',
        `
          import { sql } from 'kysely';
          import { tryJobLock } from '#bff/platform/db/job-lock';
          import { MIGRATION_LOCK_NAME } from '#bff/platform/db/migrate';
          import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
          const db = createPostgresMigrationDatabase({
            url: ${JSON.stringify(pgTestUrl)},
            timeouts: { statementTimeoutMs: 200, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 },
          });
          await db.connection().execute(async (conn) => {
            if (!(await tryJobLock(conn, MIGRATION_LOCK_NAME))) process.exit(2);
            const { rows } = await sql\`select pg_backend_pid() as pid\`.execute(conn);
            console.log(String(rows[0].pid));
            await sql\`select pg_sleep(30)\`.execute(conn);
          });
        `,
      ],
      { cwd: `${import.meta.dir}/../../..`, stdout: 'pipe' },
    );
    let pid: number | undefined;
    try {
      const reader = runner.stdout.getReader();
      const runnerPid = Number(new TextDecoder().decode((await reader.read()).value));
      pid = runnerPid;
      expect(runnerPid).toBeGreaterThan(0);
      while (!(await runnerIsSleeping(db, runnerPid))) await Bun.sleep(20);
      expect(await canTakeMigrationLock(db)).toBe(false);
      runner.kill('SIGKILL');
      await runner.exited;

      const deadline = Date.now() + 5_000;
      const released = async () => !(await backendExists(db, runnerPid)) && (await canTakeMigrationLock(db));
      let done = await released();
      while (!done && Date.now() < deadline) {
        await Bun.sleep(100);
        done = await released();
      }
      expect(await backendExists(db, runnerPid)).toBe(false);
      expect(await canTakeMigrationLock(db)).toBe(true);
    } finally {
      runner.kill('SIGKILL');
      if (pid) await sql`select pg_terminate_backend(${pid})`.execute(db);
    }
  }, 15_000);
});

describe('pendingMigrations (T057)', () => {
  beforeAll(() => testDatabase().then(() => {}));

  it('모두 적용된 DB에서는 빈 목록', async () => {
    const db = createPostgresDatabase({
      url: pgTestUrl,
      poolSize: 1,
      timeouts: { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 },
    });
    try {
      expect(await pendingMigrations(db)).toEqual([]);
    } finally {
      await db.destroy();
    }
  });
});
