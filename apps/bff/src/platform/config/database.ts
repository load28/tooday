import { ConfigError } from '#bff/platform/config-error';
import type { AppLogin } from '#bff/platform/db/app-login';
import { type Env, nonEmpty, readInteger } from '#bff/platform/env';
import { loadNodeEnv } from '#bff/platform/node-env';
import { SAFE_INTEGER, TIMER_MS, TIMER_SECONDS } from '#bff/platform/number-limits';

export interface PgTimeoutsConfig {
  /** 문장 하나의 최대 실행 시간(ms) — 서버 `statement_timeout` */
  statementTimeoutMs: number;
  /** 트랜잭션 안에서 놀고 있는 세션 상한(ms) — 서버 `idle_in_transaction_session_timeout` */
  idleInTransactionTimeoutMs: number;
  /** 풀에서 연결을 얻기까지 기다리는 상한(ms) — pg `connectionTimeoutMillis` */
  connectTimeoutMs: number;
  /**
   * T182: 빌려 간 연결에서 쿼리 하나의 응답을 기다리는 상한(ms). 넘기면 그 쿼리는 실패하고 연결은 반납 때 버린다.
   * statementTimeoutMs보다 커야 한다 — 서버가 문장을 끊는 것보다 먼저 연결을 버리지 않게.
   */
  queryResponseTimeoutMs: number;
  /** T061: 쓰지 않는 연결을 풀에서 닫는 시간(ms) — pg `idleTimeoutMillis`. 기본 30초. */
  idleTimeoutMs?: number;
  /**
   * T061: 연결 최대 수명(초) — pg `maxLifetimeSeconds`. RDS 장애 조치·RDS Proxy 교체 뒤 옛 연결을 오래 들고 있지 않고,
   * 새 Pod·새 DB 노드로 연결이 고르게 다시 퍼지게 한다. 기본 30분.
   */
  maxLifetimeSeconds?: number;
}

export interface DatabaseConfig {
  /** PostgreSQL 연결 문자열. 프로덕션은 필수, 개발은 미설정이면 docker compose PostgreSQL을 쓴다. */
  databaseUrl: string;
  pgPoolSize: number;
  /** PostgreSQL 풀 가드 — 느린 쿼리·열린 트랜잭션·연결 대기가 풀을 고갈시키지 않게. */
  pgTimeouts: PgTimeoutsConfig;
}

const SECOND_MS = 1000;
export const DEFAULT_PG_IDLE_TIMEOUT_MS = 30_000;
export const DEFAULT_PG_MAX_LIFETIME_SECONDS = 30 * 60;
/**
 * T182: 응답 상한 기본 30초 — HikariCP "Rapid Recovery" 권장(가장 긴 문장의 2~3배 또는 30초 중 긴 쪽).
 * 문장 상한 기본 10초의 3배다.
 */
export const DEFAULT_PG_QUERY_RESPONSE_TIMEOUT_MS = 30 * SECOND_MS;

/** 개발 기본 DB — docker compose(`bun run infra:up`)의 PostgreSQL. */
export const DEV_DATABASE_URL = 'postgres://tooday:tooday@127.0.0.1:5432/tooday';

/**
 * T057: 마이그레이션 Job처럼 DB만 쓰는 진입점용. 전체 설정(JWT 시크릿 등)을 요구하지 않는다.
 * 프로덕션은 DATABASE_URL 필수, 개발은 docker compose PostgreSQL.
 */
export function loadDatabaseUrl(env: Env = process.env): string {
  const isProduction = loadNodeEnv(env) === 'production';
  const url = nonEmpty(env.DATABASE_URL);
  if (url) return url;
  if (isProduction) {
    throw new ConfigError('DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다).');
  }
  return DEV_DATABASE_URL;
}

function readLogin(url: string): AppLogin | null {
  try {
    const { username, password } = new URL(url);
    return { user: decodeURIComponent(username), password: decodeURIComponent(password) };
  } catch {
    return null;
  }
}

export function loadAppLogin(env: Env = process.env): AppLogin | null {
  const isProduction = loadNodeEnv(env) === 'production';
  const value = nonEmpty(env.APP_DATABASE_URL);
  if (value === null) {
    if (isProduction) throw new ConfigError('APP_DATABASE_URL은 프로덕션에서 필수다 (마이그레이션이 앱의 로그인 계정을 만든다).');
    return null;
  }
  const login = readLogin(value);
  if (login === null || login.user === '' || !/^[!-~]+$/.test(login.password)) {
    throw new ConfigError('APP_DATABASE_URL에 사용자와 공백 없는 ASCII 비밀번호가 있어야 한다.');
  }
  return login;
}

const DATABASE_TLS_SSLMODES = new Set(['require', 'verify-ca', 'verify-full']);

/** `DATABASE_URL`이 TLS를 강제하는지 — `sslmode=require|verify-ca|verify-full`만 인정한다(prefer·allow는 평문 폴백). */
export function databaseUrlRequiresTls(url: string): boolean {
  try {
    const sslmode = new URL(url).searchParams.get('sslmode');
    return sslmode !== null && DATABASE_TLS_SSLMODES.has(sslmode.toLowerCase());
  } catch {
    return false;
  }
}

function loadPgTimeouts(env: Env): PgTimeoutsConfig {
  const statementTimeoutMs = readInteger(env, 'BFF_PG_STATEMENT_TIMEOUT_MS', { fallback: 10 * SECOND_MS, min: 1, max: TIMER_MS });
  const queryResponseTimeoutMs = readInteger(env, 'BFF_PG_QUERY_RESPONSE_TIMEOUT_MS', {
    fallback: DEFAULT_PG_QUERY_RESPONSE_TIMEOUT_MS,
    min: 1,
    max: TIMER_MS,
  });
  if (queryResponseTimeoutMs <= statementTimeoutMs) {
    throw new ConfigError(
      'BFF_PG_QUERY_RESPONSE_TIMEOUT_MS는 BFF_PG_STATEMENT_TIMEOUT_MS보다 커야 한다 (서버가 문장을 끊기 전에 연결을 버리지 않게).',
    );
  }
  return {
    statementTimeoutMs,
    idleInTransactionTimeoutMs: readInteger(env, 'BFF_PG_IDLE_IN_TX_TIMEOUT_MS', {
      fallback: 10 * SECOND_MS,
      min: 1,
      max: TIMER_MS,
    }),
    connectTimeoutMs: readInteger(env, 'BFF_PG_CONNECT_TIMEOUT_MS', { fallback: 5 * SECOND_MS, min: 1, max: TIMER_MS }),
    queryResponseTimeoutMs,
    idleTimeoutMs: readInteger(env, 'BFF_PG_IDLE_TIMEOUT_MS', { fallback: DEFAULT_PG_IDLE_TIMEOUT_MS, min: 1, max: TIMER_MS }),
    maxLifetimeSeconds: readInteger(env, 'BFF_PG_MAX_LIFETIME_SECONDS', {
      fallback: DEFAULT_PG_MAX_LIFETIME_SECONDS,
      min: 1,
      max: TIMER_SECONDS,
    }),
  };
}

export function loadDatabaseConfig(env: Env): DatabaseConfig {
  return {
    databaseUrl: loadDatabaseUrl(env),
    pgPoolSize: readInteger(env, 'BFF_PG_POOL_SIZE', { fallback: 10, min: 1, max: SAFE_INTEGER }),
    pgTimeouts: loadPgTimeouts(env),
  };
}
