import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { DEFAULT_PG_IDLE_TIMEOUT_MS, DEFAULT_PG_MAX_LIFETIME_SECONDS, type PgTimeoutsConfig } from '#bff/platform/config';
import type { DatabaseSchema } from '#bff/platform/db/schema';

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
  return databaseFromPool(buildPoolConfig(options));
}

function databaseFromPool(config: pg.PoolConfig): Kysely<DatabaseSchema> {
  return new Kysely<DatabaseSchema>({ dialect: new PostgresDialect({ pool: new pg.Pool(config) }) });
}

const MIGRATION_LOCK_TIMEOUT_MS = 3_000;
const MIGRATION_CLIENT_CHECK_INTERVAL_MS = 1_000;

/**
 * 마이그레이션 전용 단일 연결 DB — 대형 테이블 DDL이 statement_timeout(요청 경로용)에
 * 끊기지 않도록 statement_timeout은 0(무제한)으로 둔다. 잠금 대기는 lock_timeout으로 끊는다 —
 * 기다리는 DDL 뒤에 그 테이블의 요청이 줄을 서므로, 오래 못 잡으면 포기하고 Job 재시도에 맡긴다.
 * 실행기가 죽으면(Job 기한·축출) 서버는 다음 소켓 읽기까지 모르므로, 문장이 도는 중에도 연결을 확인해
 * (`client_connection_check_interval`) 끊김을 보면 그 세션을 끝낸다. 문장이 멈추고 마이그레이션 잠금과 테이블 잠금이 풀린다.
 * 사용 후 destroy()로 닫는다.
 */
export function createPostgresMigrationDatabase(options: { url: string; timeouts: PgTimeoutsConfig }): Kysely<DatabaseSchema> {
  return databaseFromPool({
    ...buildPoolConfig({ url: options.url, poolSize: 1, timeouts: { ...options.timeouts, statementTimeoutMs: 0 } }),
    lock_timeout: MIGRATION_LOCK_TIMEOUT_MS,
    options: `-c client_connection_check_interval=${MIGRATION_CLIENT_CHECK_INTERVAL_MS}`,
  });
}
