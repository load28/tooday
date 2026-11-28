import type { PgTimeoutsConfig } from '@bff/platform/config';
import type { DatabaseSchema } from '@bff/platform/db/schema';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';

/** 풀 설정 — 타임아웃은 연결 시작 파라미터로 실려 세션마다 서버가 강제한다. */
export function buildPoolConfig({
  url,
  poolSize,
  timeouts,
}: {
  url: string;
  poolSize: number;
  timeouts: PgTimeoutsConfig;
}): pg.PoolConfig {
  return {
    connectionString: url,
    max: poolSize,
    statement_timeout: timeouts.statementTimeoutMs,
    idle_in_transaction_session_timeout: timeouts.idleInTransactionTimeoutMs,
    connectionTimeoutMillis: timeouts.connectTimeoutMs,
  };
}

/** 배포 경로 — 커넥션 풀 기반 PostgreSQL. DATABASE_URL로 선택된다. */
export function createPostgresDatabase(options: {
  url: string;
  poolSize: number;
  timeouts: PgTimeoutsConfig;
}): Kysely<DatabaseSchema> {
  const pool = new pg.Pool(buildPoolConfig(options));
  return new Kysely<DatabaseSchema>({ dialect: new PostgresDialect({ pool }) });
}
