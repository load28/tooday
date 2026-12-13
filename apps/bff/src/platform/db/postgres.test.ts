import { beforeAll, describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import { loadConfig } from '#bff/platform/config';
import { pendingMigrations } from '#bff/platform/db/migrate';
import { buildPoolConfig, createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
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
    });
  });
});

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
    } finally {
      await db.destroy();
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
