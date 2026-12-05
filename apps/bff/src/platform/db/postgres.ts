import { DEFAULT_PG_IDLE_TIMEOUT_MS, DEFAULT_PG_MAX_LIFETIME_SECONDS, type PgTimeoutsConfig } from '@bff/platform/config';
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
    // T061: 놀고 있는 연결은 닫고, 오래된 연결은 교체한다(RDS 장애 조치 뒤 연결 재분산).
    idleTimeoutMillis: timeouts.idleTimeoutMs ?? DEFAULT_PG_IDLE_TIMEOUT_MS,
    maxLifetimeSeconds: timeouts.maxLifetimeSeconds ?? DEFAULT_PG_MAX_LIFETIME_SECONDS,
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

/**
 * 마이그레이션 전용 단일 연결 DB — 대형 테이블 DDL이 statement_timeout(요청 경로용)에
 * 끊기지 않도록 statement_timeout만 0(무제한)으로 둔다. 사용 후 destroy()로 닫는다.
 */
export function createPostgresMigrationDatabase(options: { url: string; timeouts: PgTimeoutsConfig }): Kysely<DatabaseSchema> {
  return createPostgresDatabase({ url: options.url, poolSize: 1, timeouts: { ...options.timeouts, statementTimeoutMs: 0 } });
}
