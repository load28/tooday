import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import {
  DEFAULT_PG_IDLE_TIMEOUT_MS,
  DEFAULT_PG_MAX_LIFETIME_SECONDS,
  type PgTimeoutsConfig,
} from '#bff/platform/config/database';
import { READINESS_CONNECTIONS } from '#bff/platform/db/app-login-accounts';
import { leasingPool } from '#bff/platform/db/pool-lease';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import type { Logger } from '#bff/platform/logging';
import { createUserTurns, type UserTurns } from '#bff/platform/user-turns';

/** 풀 설정에 싣는 타임아웃 — 응답 상한은 풀 설정이 아니라 연결을 빌려 주는 쪽(`leasingPool`)이 건다. */
type PoolTimeouts = Omit<PgTimeoutsConfig, 'queryResponseTimeoutMs'>;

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

/**
 * T185: 서버가 닫는 패킷 없이 사라지면(장애 조치·노드·네트워크 유실) BFF 소켓은 OS TCP 기본값까지 응답을 기다린다.
 * 클라이언트 소켓에도 keepalive를 켜 서버에서 30초 동안 아무것도 받지 않으면 1초 간격으로 10번(Node 기본값) 확인하고,
 * 답이 없으면 약 40초 뒤 소켓을 끊는다. 응답 상한이 없는 마이그레이션 연결이 이 장치로 끊긴다.
 */
const DEAD_SERVER_DETECTION = {
  keepAlive: true,
  keepAliveInitialDelayMillis: 30_000,
} as const satisfies Pick<pg.PoolConfig, 'keepAlive' | 'keepAliveInitialDelayMillis'>;

function startupOptions(settings: SessionSettings): string {
  return Object.entries(settings)
    .map(([name, value]) => `-c ${name}=${value}`)
    .join(' ');
}

/** 풀 설정 — 타임아웃과 세션 설정은 연결 시작 파라미터로 실려 세션마다 서버가 강제하고, 클라이언트 소켓에는 keepalive를 켠다. */
export function buildPoolConfig({
  url,
  poolSize,
  timeouts,
  settings = {},
}: {
  url: string;
  poolSize: number;
  timeouts: PoolTimeouts;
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
    ...DEAD_SERVER_DETECTION,
  };
}

export type RequestDatabase = Kysely<DatabaseSchema> & { readonly userWriteTurns: UserTurns };

/** 배포 경로 — 커넥션 풀 기반 PostgreSQL. DATABASE_URL로 선택된다. */
export function createPostgresDatabase(options: {
  url: string;
  poolSize: number;
  timeouts: PgTimeoutsConfig;
  logger: Logger;
}): RequestDatabase {
  const db = databaseFromPool(buildPoolConfig(options), {
    logger: options.logger,
    responseTimeoutMs: options.timeouts.queryResponseTimeoutMs,
  });
  return Object.assign(db, {
    userWriteTurns: createUserTurns({ concurrency: 1, maxWaitMs: options.timeouts.statementTimeoutMs }),
  });
}

export function createPostgresReadinessDatabase({
  url,
  answerWithinMs,
  logger,
}: {
  url: string;
  answerWithinMs: number;
  logger: Logger;
}): Kysely<DatabaseSchema> {
  const timeouts = {
    statementTimeoutMs: answerWithinMs,
    idleInTransactionTimeoutMs: answerWithinMs,
    connectTimeoutMs: answerWithinMs,
  };
  return databaseFromPool(buildPoolConfig({ url, poolSize: READINESS_CONNECTIONS, timeouts }), {
    logger,
    responseTimeoutMs: answerWithinMs,
  });
}

/**
 * 로그에 싣는 오류 필드 — code(서버 오류면 SQLSTATE, 소켓 오류면 Node 오류 코드)와 message만.
 * 오류 객체를 통째로 싣지 않는다: 풀은 오류에 클라이언트를 붙이고(`err.client`), 그 안에 연결 설정(비밀번호)이 있다.
 */
function connectionErrorFields(error: Error & { code?: unknown }): Record<string, string> {
  return typeof error.code === 'string' ? { code: error.code, message: error.message } : { message: error.message };
}

/**
 * T180: 서버가 연결을 끊으면(장애 조치·재부팅·`pg_terminate_backend`) 클라이언트가 'error'를 낸다. 듣는 쪽이 없으면
 * 처리되지 않은 오류로 프로세스가 끝난다. 풀은 놀고 있는 연결에만 자기 리스너를 달고, 빌려 주는 동안은 떼어 둔다.
 * 그래서 놀 때는 풀의 'error'를, 빌려 간 동안은 그 클라이언트의 'error'를 듣는다 — 한 사건이 두 번 찍히지 않게 나눈다.
 * 풀은 반납할 때 자기 리스너를 다시 단 뒤 'release'를 내므로 리스너가 비는 틈이 없다. 끊긴 연결은 풀이 버린다.
 * 연결은 `leasingPool`(T182)을 거쳐 빌려 준다 — 응답하지 않거나 세션이 끝난 연결도 반납 때 버린다.
 */
function databaseFromPool(
  config: pg.PoolConfig,
  { logger, responseTimeoutMs }: { logger: Logger; responseTimeoutMs: number | null },
): Kysely<DatabaseSchema> {
  const pool = new pg.Pool(config);
  const report = (error: Error) => logger.warn('database_connection_error', connectionErrorFields(error));
  pool.on('error', report);
  pool.on('acquire', (client) => client.on('error', report));
  pool.on('release', (_error, client) => client.removeListener('error', report));
  return new Kysely<DatabaseSchema>({ dialect: new PostgresDialect({ pool: leasingPool(pool, { responseTimeoutMs, logger }) }) });
}

const MIGRATION_LOCK_TIMEOUT_MS = 3_000;
const MIGRATION_CLIENT_CHECK_INTERVAL_MS = 1_000;

/**
 * 마이그레이션 전용 단일 연결 DB — 대형 테이블 DDL이 statement_timeout(요청 경로용)에
 * 끊기지 않도록 statement_timeout은 0(무제한)으로 둔다. 잠금 대기는 lock_timeout으로 끊는다 —
 * 기다리는 DDL 뒤에 그 테이블의 요청이 줄을 서므로, 오래 못 잡으면 포기하고 실행기(`migrateToLatest`)가 다시 한다.
 * 실행기가 죽으면(Job 기한·축출) 서버는 다음 소켓 읽기까지 모르므로, 문장이 도는 중에도 연결을 확인해
 * (`client_connection_check_interval`) 끊김을 보면 그 세션을 끝낸다. 문장이 멈추고 마이그레이션 잠금과 테이블 잠금이 풀린다.
 * 닫는 패킷 없이 사라진 경우는 keepalive(`DEAD_CLIENT_DETECTION`)가 소켓을 끊은 뒤 이 확인이 본다.
 * 문장 시간에 상한이 없으므로 응답 상한(T182)도 걸지 않는다. 반대로 서버가 사라지면 클라이언트 keepalive(`DEAD_SERVER_DETECTION`)가 끊는다. 세션을 끝내는 오류를 받은 연결은 요청 풀처럼 반납 때 버린다.
 * 사용 후 destroy()로 닫는다.
 */
export function createPostgresMigrationDatabase(options: {
  url: string;
  timeouts: PoolTimeouts;
  logger: Logger;
}): Kysely<DatabaseSchema> {
  return databaseFromPool(
    {
      ...buildPoolConfig({
        url: options.url,
        poolSize: 1,
        timeouts: { ...options.timeouts, statementTimeoutMs: 0 },
        settings: { client_connection_check_interval: MIGRATION_CLIENT_CHECK_INTERVAL_MS },
      }),
      lock_timeout: MIGRATION_LOCK_TIMEOUT_MS,
    },
    { logger: options.logger, responseTimeoutMs: null },
  );
}
