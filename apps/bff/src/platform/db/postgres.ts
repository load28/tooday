import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { DEFAULT_PG_IDLE_TIMEOUT_MS, DEFAULT_PG_MAX_LIFETIME_SECONDS, type PgTimeoutsConfig } from '#bff/platform/config';
import type { DatabaseSchema } from '#bff/platform/db/schema';

/** 연결 시작 때 서버에 거는 세션 설정 — 이름은 PostgreSQL 설정 이름, 값은 그 설정의 기본 단위다. */
type SessionSettings = Readonly<Record<string, number>>;

/**
 * T178: 클라이언트가 닫는 패킷 없이 사라지면(노드·네트워크 유실) 서버는 그 세션을 OS TCP 기본값(Linux 2시간 넘게)까지 살려 둔다.
 * 그동안 세션이 쥔 잠금(주기 작업·마이그레이션의 advisory 잠금, 트랜잭션 잠금)도 남는다. 서버 소켓에 상한을 걸어 약 60초 뒤 끊는다:
 * 놀고 있는 연결은 keepalive(30초 조용하면 10초 간격 3번), 보낸 데이터가 확인되지 않는 연결은 `tcp_user_timeout`.
 * 끊기면 서버가 세션을 끝내 잠금이 풀린다. 유닉스 소켓 연결에서는 서버가 이 값을 무시한다(TCP가 아니다).
 */
const DEAD_CLIENT_DETECTION: SessionSettings = {
  tcp_keepalives_idle: 30,
  tcp_keepalives_interval: 10,
  tcp_keepalives_count: 3,
  tcp_user_timeout: 60_000,
};

function startupOptions(settings: SessionSettings): string {
  return Object.entries(settings)
    .map(([name, value]) => `-c ${name}=${value}`)
    .join(' ');
}

/** 풀 설정 — 타임아웃과 세션 설정은 연결 시작 파라미터로 실려 세션마다 서버가 강제한다. */
export function buildPoolConfig({
  url,
  poolSize,
  timeouts,
  settings = {},
}: {
  url: string;
  poolSize: number;
  timeouts: PgTimeoutsConfig;
  /** 이 풀에만 더 거는 세션 설정 */
  settings?: SessionSettings;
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
    options: startupOptions({ ...DEAD_CLIENT_DETECTION, ...settings }),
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
 * 닫는 패킷 없이 사라진 경우는 keepalive(`DEAD_CLIENT_DETECTION`)가 소켓을 끊은 뒤 이 확인이 본다.
 * 사용 후 destroy()로 닫는다.
 */
export function createPostgresMigrationDatabase(options: { url: string; timeouts: PgTimeoutsConfig }): Kysely<DatabaseSchema> {
  return databaseFromPool({
    ...buildPoolConfig({
      url: options.url,
      poolSize: 1,
      timeouts: { ...options.timeouts, statementTimeoutMs: 0 },
      settings: { client_connection_check_interval: MIGRATION_CLIENT_CHECK_INTERVAL_MS },
    }),
    lock_timeout: MIGRATION_LOCK_TIMEOUT_MS,
  });
}
