import { beforeAll, describe, expect, it, spyOn } from 'bun:test';
import net from 'node:net';
import { type Kysely, sql } from 'kysely';
import { loadConfig } from '#bff/platform/config';
import { READINESS_CONNECTIONS } from '#bff/platform/db/app-login-accounts';
import { releaseJobLock, tryJobLock } from '#bff/platform/db/job-lock';
import { MIGRATION_LOCK_NAME, pendingMigrations } from '#bff/platform/db/migrate';
import { DatabaseResponseTimeoutError } from '#bff/platform/db/pool-lease';
import {
  buildPoolConfig,
  createPostgresDatabase,
  createPostgresMigrationDatabase,
  createPostgresReadinessDatabase,
} from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { ownerDatabase, pgAppTestUrl, pgTestUrl, testDatabase } from '#bff/platform/db/testing';
import { rejectionOf, silentLogger } from '#bff/platform/testing';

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
      keepAlive: true,
      keepAliveInitialDelayMillis: 30_000,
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
      url: pgAppTestUrl,
      poolSize: 1,
      timeouts: {
        statementTimeoutMs: 200,
        idleInTransactionTimeoutMs: 10_000,
        connectTimeoutMs: 5_000,
        queryResponseTimeoutMs: 30_000,
      },
      logger: silentLogger,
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
      logger: silentLogger,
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
    const timeouts = {
      statementTimeoutMs: 10_000,
      idleInTransactionTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      queryResponseTimeoutMs: 30_000,
    };
    const app = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 1, timeouts, logger: silentLogger });
    const migration = createPostgresMigrationDatabase({ url: pgTestUrl, timeouts, logger: silentLogger });
    try {
      expect(await showDeadClientSettings(app)).toEqual(EXPECTED_DEAD_CLIENT_SETTINGS);
      expect(await showDeadClientSettings(migration)).toEqual(EXPECTED_DEAD_CLIENT_SETTINGS);
    } finally {
      await Promise.all([app.destroy(), migration.destroy()]);
    }
  });

  it('요청 풀과 마이그레이션 연결 모두 서버가 사라지면 약 40초 뒤 끊도록 클라이언트 소켓에 keepalive를 켠다 (T185)', async () => {
    const timeouts = {
      statementTimeoutMs: 10_000,
      idleInTransactionTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      queryResponseTimeoutMs: 30_000,
    };
    const setKeepAlive = spyOn(net.Socket.prototype, 'setKeepAlive');
    const keepAliveCallsOf = async (db: Kysely<DatabaseSchema>) => {
      const before = setKeepAlive.mock.calls.length;
      await sql`select 1`.execute(db);
      return setKeepAlive.mock.calls.slice(before);
    };
    const app = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 1, timeouts, logger: silentLogger });
    const migration = createPostgresMigrationDatabase({ url: pgTestUrl, timeouts, logger: silentLogger });
    try {
      expect(await keepAliveCallsOf(app)).toEqual([[true, 30_000]]);
      expect(await keepAliveCallsOf(migration)).toEqual([[true, 30_000]]);
    } finally {
      setKeepAlive.mockRestore();
      await Promise.all([app.destroy(), migration.destroy()]);
    }
  });

  it('마이그레이션 전용 연결은 다른 트랜잭션이 쥔 잠금을 lock_timeout까지만 기다린다', async () => {
    const db = await testDatabase();
    const migration = createPostgresMigrationDatabase({
      url: pgTestUrl,
      timeouts: { statementTimeoutMs: 200, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000 },
      logger: silentLogger,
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
    const db = await ownerDatabase();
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
            logger: { info() {}, warn() {}, error() {} },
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

type ChildLog = { event: string; fields: Record<string, unknown> };
type ChildRun = { exitCode: number; logs: ChildLog[]; result: Record<string, unknown> | undefined };

const DATABASE_KINDS = {
  '요청 풀': 'createPostgresDatabase({ url: appUrl, poolSize: 2, timeouts, logger })',
  '마이그레이션 연결': 'createPostgresMigrationDatabase({ url: ownerUrl, timeouts, logger })',
} as const;

/**
 * 시나리오를 자식 프로세스에서 돌린다 — 처리되지 않은 'error'는 프로세스를 끝내므로 테스트 러너 밖에서 본다.
 * 끊는 동작은 운영처럼 모듈 평가가 끝난 뒤(setTimeout 안)에 한다. 자식은 로그·결과·알게 된 백엔드 pid를 JSON 줄로 찍고,
 * 부모는 테스트가 실패해도 그 pid를 모두 끊어 서버에 세션을 남기지 않는다.
 */
async function runDisconnectScenario(createDatabase: string, scenario: string): Promise<ChildRun> {
  const child = Bun.spawn(
    [
      'bun',
      '-e',
      `
        import { sql } from 'kysely';
        import pg from 'pg';
        import { createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
        const appUrl = ${JSON.stringify(pgAppTestUrl)};
        const ownerUrl = ${JSON.stringify(pgTestUrl)};
        const timeouts = { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000, queryResponseTimeoutMs: 30_000 };
        const logs = [];
        const print = (line) => console.log(JSON.stringify(line));
        const logger = {
          info() {},
          error() {},
          warn(event, fields) {
            logs.push(event);
            print({ log: { event, fields } });
          },
        };
        const db = ${createDatabase};
        const pidOf = async (q) => {
          const { rows } = await sql\`select pg_backend_pid() as pid\`.execute(q);
          print({ backend: rows[0].pid });
          return rows[0].pid;
        };
        const admin = async (text, values) => {
          const client = new pg.Client({ connectionString: ownerUrl });
          await client.connect();
          try {
            return (await client.query(text, values)).rows;
          } finally {
            await client.end();
          }
        };
        const terminate = (pid) => admin('select pg_terminate_backend($1)', [pid]);
        const logged = async (count) => {
          while (logs.length < count) await Bun.sleep(10);
        };
        setTimeout(async () => {
          try {
            ${scenario}
          } finally {
            await db.destroy();
          }
        }, 0);
      `,
    ],
    { cwd: `${import.meta.dir}/../../..`, stdout: 'pipe', stderr: 'pipe' },
  );
  const lines: Record<string, unknown>[] = [];
  try {
    const exitCode = await child.exited;
    const stdout = await new Response(child.stdout).text();
    lines.push(
      ...stdout
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line)),
    );
    return {
      exitCode,
      logs: lines.flatMap((line) => (line.log ? [line.log as ChildLog] : [])),
      result: lines.find((line) => line.result)?.result as Record<string, unknown> | undefined,
    };
  } finally {
    child.kill('SIGKILL');
    const db = await ownerDatabase();
    for (const line of lines) {
      if (typeof line.backend === 'number') await sql`select pg_terminate_backend(${line.backend})`.execute(db);
    }
  }
}

// T180: 서버가 연결을 끊어도(장애 조치·재부팅·pg_terminate_backend) 프로세스는 살아 있고, code·message만 로그에 남는다.
describe('서버가 연결을 끊을 때 (T180, PostgreSQL)', () => {
  beforeAll(() => testDatabase().then(() => {}));

  for (const [kind, createDatabase] of Object.entries(DATABASE_KINDS)) {
    it(`${kind}: 놀고 있는 연결이 끊기면 경고 한 줄을 남기고 다음 쿼리는 새 연결로 한다`, async () => {
      const run = await runDisconnectScenario(
        createDatabase,
        `
          const before = await pidOf(db);
          await terminate(before);
          await logged(1);
          const after = await pidOf(db);
          print({ result: { before, after } });
        `,
      );
      expect(run.exitCode).toBe(0);
      expect(run.logs).toEqual([{ event: 'database_connection_error', fields: { code: '57P01', message: expect.any(String) } }]);
      expect(run.result?.after).not.toBe(run.result?.before);
    }, 15_000);

    it(`${kind}: 빌려 간 연결이 쿼리 사이에 끊기면 그 연결의 다음 쿼리만 거절되고 반납 뒤 새 연결로 한다`, async () => {
      const run = await runDisconnectScenario(
        createDatabase,
        `
          let before;
          let rejected;
          await db.connection().execute(async (conn) => {
            before = await pidOf(conn);
            await terminate(before);
            await logged(1);
            rejected = await pidOf(conn).then(() => false, () => true);
          });
          const after = await pidOf(db);
          print({ result: { before, after, rejected } });
        `,
      );
      expect(run.exitCode).toBe(0);
      expect(run.logs.length).toBeGreaterThanOrEqual(1);
      expect(run.logs.length).toBeLessThanOrEqual(2);
      expect(run.logs[0]).toEqual({ event: 'database_connection_error', fields: { code: '57P01', message: expect.any(String) } });
      for (const log of run.logs) expect(Object.keys(log.fields).every((key) => key === 'code' || key === 'message')).toBe(true);
      expect(run.result?.rejected).toBe(true);
      expect(run.result?.after).not.toBe(run.result?.before);
    }, 15_000);

    it(`${kind}: 도는 쿼리의 연결이 끊기면 그 쿼리는 57P01로 거절되고, 반납 전에 소켓 닫힘을 본 연결은 버려진다`, async () => {
      const run = await runDisconnectScenario(
        createDatabase,
        `
          let before;
          let code;
          await db.connection().execute(async (conn) => {
            before = await pidOf(conn);
            const sleeping = sql\`select pg_sleep(30)\`.execute(conn).then(() => null, (error) => error.code);
            const isSleeping = async () =>
              (await admin("select 1 from pg_stat_activity where pid = $1 and query = 'select pg_sleep(30)' and state = 'active'", [before])).length === 1;
            while (!(await isSleeping())) await Bun.sleep(10);
            await terminate(before);
            code = await sleeping;
            await logged(1);
          });
          const after = await pidOf(db);
          print({ result: { before, after, code } });
        `,
      );
      expect(run.exitCode).toBe(0);
      expect(run.logs).toEqual([{ event: 'database_connection_error', fields: { message: expect.any(String) } }]);
      expect(run.result?.code).toBe('57P01');
      expect(run.result?.after).not.toBe(run.result?.before);
    }, 15_000);
  }
});

async function backendPid(db: Kysely<DatabaseSchema>): Promise<number> {
  const { rows } = await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(db);
  const pid = rows[0]?.pid;
  if (pid === undefined) throw new Error('no backend pid');
  return pid;
}

async function waitUntilSleeping(admin: Kysely<DatabaseSchema>, pid: number, query: string): Promise<void> {
  const sleeping = async () => {
    const { rows } = await sql<{ n: number }>`
      select count(*)::int as n from pg_stat_activity where pid = ${pid} and state = 'active' and query = ${query}
    `.execute(admin);
    return rows[0]?.n === 1;
  };
  while (!(await sleeping())) await Bun.sleep(10);
}

// T182: 빌려 간 연결이 응답하지 않거나 세션이 끝나면 반납 때 버리고, 다음 요청은 새 연결로 한다.
describe('응답하지 않거나 세션이 끝난 연결 (T182, PostgreSQL)', () => {
  beforeAll(() => testDatabase().then(() => {}));

  it('요청 풀: 응답 상한을 넘긴 쿼리는 DatabaseResponseTimeoutError로 끝나고, 그 연결은 버려져 다음 쿼리는 새 연결로 한다', async () => {
    const admin = await ownerDatabase();
    const db = createPostgresDatabase({
      url: pgAppTestUrl,
      poolSize: 1,
      timeouts: {
        statementTimeoutMs: 50_000,
        idleInTransactionTimeoutMs: 10_000,
        connectTimeoutMs: 5_000,
        queryResponseTimeoutMs: 300,
      },
      logger: silentLogger,
    });
    let before: number | undefined;
    try {
      before = await backendPid(db);
      const failure = await rejectionOf(sql`select pg_sleep(5)`.execute(db));
      expect(failure).toBeInstanceOf(DatabaseResponseTimeoutError);
      const after = await backendPid(db);
      expect(after).not.toBe(before);
    } finally {
      if (before !== undefined) await sql`select pg_terminate_backend(${before})`.execute(admin);
      await db.destroy();
    }
  }, 10_000);

  it('요청 풀: 트랜잭션 안에서 응답 상한을 넘기면 트랜잭션도 같은 DatabaseResponseTimeoutError로 끝나고, 다음 쿼리는 새 연결로 한다', async () => {
    const admin = await ownerDatabase();
    const db = createPostgresDatabase({
      url: pgAppTestUrl,
      poolSize: 1,
      timeouts: {
        statementTimeoutMs: 50_000,
        idleInTransactionTimeoutMs: 10_000,
        connectTimeoutMs: 5_000,
        queryResponseTimeoutMs: 300,
      },
      logger: silentLogger,
    });
    let before: number | undefined;
    try {
      before = await backendPid(db);
      const failure = await rejectionOf(db.transaction().execute((trx) => sql`select pg_sleep(5)`.execute(trx)));
      expect(failure).toBeInstanceOf(DatabaseResponseTimeoutError);
      expect(await backendPid(db)).not.toBe(before);
    } finally {
      if (before !== undefined) await sql`select pg_terminate_backend(${before})`.execute(admin);
      await db.destroy();
    }
  }, 10_000);

  it('요청 풀: 도는 쿼리의 세션이 끝나면 오류는 severity FATAL·57P01이고, 소켓 닫힘을 기다리지 않고 반납해도 연결은 버려진다', async () => {
    const admin = await ownerDatabase();
    const db = createPostgresDatabase({
      url: pgAppTestUrl,
      poolSize: 1,
      timeouts: {
        statementTimeoutMs: 10_000,
        idleInTransactionTimeoutMs: 10_000,
        connectTimeoutMs: 5_000,
        queryResponseTimeoutMs: 30_000,
      },
      logger: silentLogger,
    });
    try {
      let before: number | undefined;
      const failure = await db.connection().execute(async (conn) => {
        const pid = await backendPid(conn);
        before = pid;
        const sleeping = rejectionOf(sql`select pg_sleep(30)`.execute(conn));
        await waitUntilSleeping(admin, pid, 'select pg_sleep(30)');
        await sql`select pg_terminate_backend(${pid})`.execute(admin);
        return sleeping;
      });
      expect(failure).toMatchObject({ severity: 'FATAL', code: '57P01' });
      expect(await backendPid(db)).not.toBe(before);
    } finally {
      await db.destroy();
    }
  }, 10_000);

  it('마이그레이션 연결: 응답 상한이 든 설정을 받아도 상한 없이 끝까지 기다린다', async () => {
    const timeouts = {
      statementTimeoutMs: 200,
      idleInTransactionTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      queryResponseTimeoutMs: 300,
    };
    const migration = createPostgresMigrationDatabase({ url: pgTestUrl, timeouts, logger: silentLogger });
    try {
      const { rows } = await sql<{ done: number }>`select 1 as done from pg_sleep(1)`.execute(migration);
      expect(rows).toEqual([{ done: 1 }]);
    } finally {
      await migration.destroy();
    }
  }, 10_000);
});

describe('createPostgresReadinessDatabase (T335, PostgreSQL)', () => {
  beforeAll(() => testDatabase().then(() => {}));

  it('점검이 겹쳐도 연결은 연결 예산이 세는 만큼만 연다', async () => {
    const db = createPostgresReadinessDatabase({ url: pgAppTestUrl, answerWithinMs: 2_000, logger: silentLogger });
    try {
      const pids = await Promise.all(Array.from({ length: 5 }, () => backendPid(db)));
      expect(new Set(pids).size).toBe(READINESS_CONNECTIONS);
    } finally {
      await db.destroy();
    }
  });

  it('문장의 상한은 점검이 기다리는 시간이다', async () => {
    const db = createPostgresReadinessDatabase({ url: pgAppTestUrl, answerWithinMs: 300, logger: silentLogger });
    try {
      const { rows } = await sql<{ statement_timeout: string }>`show statement_timeout`.execute(db);
      expect(rows).toEqual([{ statement_timeout: '300ms' }]);
    } finally {
      await db.destroy();
    }
  });

  it('붙었는데 서버가 인사하지 않아도 점검이 기다리는 시간 뒤에 자리를 비운다', async () => {
    const silentServer = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const db = createPostgresReadinessDatabase({
      url: `postgres://nobody@127.0.0.1:${silentServer.port}/nowhere`,
      answerWithinMs: 100,
      logger: silentLogger,
    });
    try {
      const attempt = rejectionOf(sql`select 1`.execute(db)).then(() => 'gave up');
      expect(await Promise.race([attempt, Bun.sleep(2_000).then(() => 'still waiting')])).toBe('gave up');
    } finally {
      silentServer.stop(true);
      await db.destroy();
    }
  });
});

describe('pendingMigrations (T057)', () => {
  beforeAll(() => testDatabase().then(() => {}));

  it('모두 적용된 DB에서는 빈 목록', async () => {
    const db = createPostgresDatabase({
      url: pgAppTestUrl,
      poolSize: 1,
      timeouts: {
        statementTimeoutMs: 10_000,
        idleInTransactionTimeoutMs: 10_000,
        connectTimeoutMs: 5_000,
        queryResponseTimeoutMs: 30_000,
      },
      logger: silentLogger,
    });
    try {
      expect(await pendingMigrations(db)).toEqual([]);
    } finally {
      await db.destroy();
    }
  });
});
