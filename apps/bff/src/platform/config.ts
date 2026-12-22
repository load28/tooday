import { ConfigError } from '#bff/platform/config-error';
import type { AppLogin } from '#bff/platform/db/app-login';
import { loadLogFormat } from '#bff/platform/log-format';
import type { LogFormat } from '#bff/platform/logging';
import { loadNodeEnv } from '#bff/platform/node-env';

export { ConfigError };

export interface BffConfig {
  port: number;
  allowedOrigins: string[];
  accessCookieName: string;
  refreshCookieName: string;
  cookieSecure: boolean;
  /** 액세스 JWT 서명 시크릿(HS256). 프로덕션에서는 필수. */
  jwtSecret: string;
  /** 액세스 토큰 수명 — 짧다. 만료 시 리프레시로 재발급. */
  accessTtlMs: number;
  /** 리프레시 idle 수명(슬라이딩) — 회전할 때마다 이만큼 다시 연장된다. */
  refreshIdleTtlMs: number;
  /** 리프레시 절대 수명(하드캡) — 로그인 시 박히고 회전해도 안 늘어난다. */
  refreshAbsoluteTtlMs: number;
  /**
   * T063: 동시 갱신 유예(ms). 회전된 토큰이 이 시간 안에 다시 오면 재사용으로 보지 않는다(세션 유지, 회전만 거절).
   * 같은 브라우저의 여러 탭·롤링 배포 뒤 재접속이 동시에 갱신해도 로그아웃되지 않게 한다. 생략하면 저장소 기본값(20초).
   */
  refreshReuseGraceMs?: number;
  /** PostgreSQL 연결 문자열. 프로덕션은 필수, 개발은 미설정이면 docker compose PostgreSQL을 쓴다. */
  databaseUrl: string;
  pgPoolSize: number;
  // ── T051-A 인증·남용 방지 ──
  /** 클라이언트 IP 판별에 믿을 프록시 홉 수. 0이면 소켓 주소, N>0이면 X-Forwarded-For 오른쪽에서 N번째 값. */
  trustedProxyHops: number;
  /** 레이트 리밋 규칙별 한도(고정 윈도). */
  rateLimits: RateLimitsConfig;
  /** SSE(/sync/events) 사용자당 동시 연결 상한 — 인스턴스 로컬 카운트. */
  sseMaxConnectionsPerUser: number;
  /** SSE 연결 최대 수명(ms) — 지나면 서버가 닫고 클라이언트가 재인증하며 다시 붙는다(스펙 v1.2: 15분). */
  sseMaxLifetimeMs: number;
  /** 이메일 HMAC 시크릿(로그인 한도 키·보안 로그 emailHash). JWT 시크릿과 분리(스펙 v1.5). */
  emailHashSecret: string;
  /** Redis 연결 문자열. 설정 시 리프레시 토큰 저장소로 Redis를 쓴다(미설정이면 DB 테이블). */
  redisUrl: string | null;
  logFormat: LogFormat;
  /** 요청 로거를 붙일지 — 테스트에서는 로그 소음을 없애려 끈다. */
  logRequests: boolean;

  // --- HTTP 경계 (T051 B) ---
  /** 실행 환경이 production(platform/node-env.ts 규칙). HSTS 등 프로덕션 전용 방어를 켠다. */
  isProduction: boolean;
  /** 요청 바디 상한(바이트). 넘으면 413. */
  bodyLimitBytes: number;
  /** PostgreSQL 풀 가드 — 느린 쿼리·열린 트랜잭션·연결 대기가 풀을 고갈시키지 않게. */
  pgTimeouts: PgTimeoutsConfig;

  // --- 사용자별 쿼터 (T051 C) ---
  /** 삭제되지 않은 태스크·프로젝트 최대 개수. 넘는 생성은 QUOTA_EXCEEDED(422). */
  quotas: UserQuotas;

  // --- JWT 키 회전 (T051 D) ---
  /** 이전 서명 키(BFF_JWT_SECRET_PREVIOUS) — 검증에만 쓴다. 없으면 null/생략. */
  jwtSecretPrevious?: string | null;

  // --- 자원 보호 (T052 C) ---
  /** argon2 해시·검증 동시성 제한(인스턴스 로컬). 대기열이 차면 SERVER_BUSY(503). */
  passwordHash: PasswordHashLimits;
  /** sessions_valid_after 캐시 TTL(ms) — Redis·인스턴스 LRU 공통. 상한 30초(v1.1). */
  sessionCutoffCacheTtlMs: number;
}

export interface PasswordHashLimits {
  /** 동시에 돌 수 있는 해시·검증 수 (BFF_PASSWORD_HASH_CONCURRENCY) */
  concurrency: number;
  /** 기다릴 수 있는 해시·검증 수 (BFF_PASSWORD_HASH_QUEUE) — 넘으면 즉시 503 */
  queueLimit: number;
}

export const DEFAULT_PASSWORD_HASH_LIMITS: PasswordHashLimits = { concurrency: 4, queueLimit: 64 };
/** 캐시 TTL 기본값이자 상한 — 다른 인스턴스가 옛 cutoff를 읽을 수 있는 최대 시간 (T052 v1.1) */
export const MAX_SESSION_CUTOFF_CACHE_TTL_MS = 30_000;

function readSessionCutoffCacheTtl(env: Record<string, string | undefined>): number {
  const name = 'BFF_SESSION_CUTOFF_CACHE_TTL_MS';
  const value = readPositiveNumber(env, name, MAX_SESSION_CUTOFF_CACHE_TTL_MS);
  if (value > MAX_SESSION_CUTOFF_CACHE_TTL_MS) {
    throw new ConfigError(
      `${name}는 ${MAX_SESSION_CUTOFF_CACHE_TTL_MS} 이하여야 한다 (비밀번호 변경 뒤 옛 토큰이 통과하는 최대 시간).`,
    );
  }
  return value;
}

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

export const DEFAULT_PG_IDLE_TIMEOUT_MS = 30_000;
export const DEFAULT_PG_MAX_LIFETIME_SECONDS = 30 * 60;

export interface UserQuotas {
  tasksPerUser: number;
  projectsPerUser: number;
}

export const DEFAULT_USER_QUOTAS: UserQuotas = { tasksPerUser: 10_000, projectsPerUser: 200 };

/** 쿼터 env — 양의 정수가 아니면 기동 실패(값은 메시지에 넣지 않는다). */
function readQuota(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = nonEmpty(env[name]);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new ConfigError(`${name}는 1 이상의 정수여야 한다.`);
  }
  return value;
}

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEV_JWT_SECRET = 'tooday-dev-insecure-jwt-secret-change-me';
/** 개발 기본 DB — docker compose(`bun run infra:up`)의 PostgreSQL. */
export const DEV_DATABASE_URL = 'postgres://tooday:tooday@127.0.0.1:5432/tooday';

/**
 * T057: 마이그레이션 Job처럼 DB만 쓰는 진입점용. 전체 설정(JWT 시크릿 등)을 요구하지 않는다.
 * 프로덕션은 DATABASE_URL 필수, 개발은 docker compose PostgreSQL.
 */
export function loadDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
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

export function loadAppLogin(env: Record<string, string | undefined> = process.env): AppLogin | null {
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

const DEFAULT_BODY_LIMIT_BYTES = 100 * 1024;

/**
 * BFF_JWT_SECRET_PREVIOUS 읽기 — 프로덕션 규칙은 현재 키와 같다(32바이트 이상, dev 기본값 금지).
 * 값은 메시지에 넣지 않는다. 현재 키와 같으면 기동 실패(v1.6).
 */
function readPreviousJwtSecret(
  env: Record<string, string | undefined>,
  isProduction: boolean,
  currentSecret: string,
): string | null {
  const previous = readSecret(env, 'BFF_JWT_SECRET_PREVIOUS');
  if (previous === null) return null;
  if (previous === currentSecret) {
    throw new ConfigError('BFF_JWT_SECRET_PREVIOUS가 BFF_JWT_SECRET와 같다. 회전하려면 서로 다른 키여야 한다.');
  }
  if (isProduction) assertStrongSecret('BFF_JWT_SECRET_PREVIOUS', previous, DEV_JWT_SECRET);
  return previous;
}

const SECOND_MS = 1000;

/** 숫자 env 파싱 — 비어 있으면 기본값, NaN·Infinity·음수면 기동 실패. */
export function readNonNegativeNumber(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = nonEmpty(env[name]);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new ConfigError(`${name}는 0 이상의 유한한 숫자여야 한다.`);
  }
  return value;
}

/**
 * 0이 방어를 끄거나 서비스를 깨는 숫자 env 파싱 — 비어 있으면 기본값, 1 미만·NaN·Infinity면 기동 실패.
 * (예: Postgres `statement_timeout=0`은 타임아웃 해제, 바디 상한·TTL·풀 크기 0은 모든 요청 실패)
 */
export function readPositiveNumber(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const value = readNonNegativeNumber(env, name, fallback);
  if (value < 1) {
    throw new ConfigError(`${name}는 1 이상의 유한한 숫자여야 한다.`);
  }
  return value;
}

/**
 * 불리언 env — 비어 있으면 false, 'true'/'false'만 허용한다.
 * 'yes'·'1' 같은 오타가 조용히 false로 읽혀 방어가 꺼진 채 뜨지 않게 기동을 실패시킨다.
 */
export function readBooleanFlag(env: Record<string, string | undefined>, name: string, fallback = false): boolean {
  const raw = nonEmpty(env[name]);
  if (raw === null) return fallback;
  const flag = raw.toLowerCase();
  if (flag === 'false') return false;
  if (flag === 'true') return true;
  throw new ConfigError(`${name}는 true 또는 false여야 한다.`);
}

export const MIN_SECRET_BYTES = 32;

function assertStrongSecret(name: string, value: string, devDefault: string): void {
  if (value === devDefault) {
    throw new ConfigError(`${name}에 개발용 기본값을 쓸 수 없다.`);
  }
  if (new TextEncoder().encode(value).byteLength < MIN_SECRET_BYTES) {
    throw new ConfigError(`${name}는 ${MIN_SECRET_BYTES}바이트 이상이어야 한다.`);
  }
}

function readSecret(env: Record<string, string | undefined>, name: string): string | null {
  const raw = env[name];
  const value = nonEmpty(raw);
  if (value !== null && value !== raw) {
    throw new ConfigError(`${name}의 앞뒤에 공백·줄바꿈이 있다. 값을 그대로 키로 쓰므로 떼고 다시 넣어야 한다.`);
  }
  return value;
}

/** 비어 있지 않은 env 값 — 공백만 있으면 미설정으로 본다. */
function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

// ── 전송 암호화 (T052 B) ──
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

/** `REDIS_URL`이 TLS(`rediss://`)인지. */
export function redisUrlUsesTls(url: string): boolean {
  try {
    return new URL(url).protocol === 'rediss:';
  } catch {
    return false;
  }
}

/** 프로덕션 기동 전 검증 — 약한 시크릿, 평문/와일드카드 origin, 다중 인스턴스에서 깨지는 배포 설정을 거부한다. */
function assertProductionConfig({
  env,
  jwtSecret,
  allowedOrigins,
  databaseUrl,
  redisUrl,
}: {
  env: Record<string, string | undefined>;
  jwtSecret: string | null;
  allowedOrigins: string[];
  databaseUrl: string;
  redisUrl: string | null;
}): void {
  // T052 B: 프록시 홉 미설정을 0으로 넘겨짚으면 LB 뒤에서 모든 사용자가 LB IP 하나로 묶여
  // IP 한도를 나눠 쓴다(한 사람이 전체 로그인을 막을 수 있다). 직접 노출 배포는 0을 명시한다.
  if (nonEmpty(env.BFF_TRUSTED_PROXY_HOPS) === null) {
    throw new ConfigError('BFF_TRUSTED_PROXY_HOPS는 프로덕션에서 필수다 (프록시·LB 뒤면 그 단 수, 직접 노출이면 0을 명시한다).');
  }
  // T052 B: Redis 없이 여러 인스턴스가 뜨면 모든 한도가 인스턴스 수만큼 늘어난다.
  if (redisUrl === null && !readBooleanFlag(env, 'BFF_SINGLE_INSTANCE')) {
    throw new ConfigError(
      'REDIS_URL은 프로덕션에서 필수다 (인스턴스 간 레이트 리밋·세션 공유). 단일 인스턴스 배포만 BFF_SINGLE_INSTANCE=true로 예외를 명시한다.',
    );
  }
  // T052 B: 전송 암호화 — 기본은 경고(사설망 배포 허용), BFF_REQUIRE_TLS_BACKENDS=true면 기동 실패.
  if (readBooleanFlag(env, 'BFF_REQUIRE_TLS_BACKENDS')) {
    if (!databaseUrlRequiresTls(databaseUrl)) {
      throw new ConfigError('BFF_REQUIRE_TLS_BACKENDS=true인데 DATABASE_URL에 sslmode=require|verify-ca|verify-full이 없다.');
    }
    if (redisUrl !== null && !redisUrlUsesTls(redisUrl)) {
      throw new ConfigError('BFF_REQUIRE_TLS_BACKENDS=true인데 REDIS_URL이 rediss://가 아니다.');
    }
  }
  if (jwtSecret === null) {
    throw new ConfigError('BFF_JWT_SECRET는 프로덕션에서 필수다 (액세스 토큰 서명 키).');
  }
  assertStrongSecret('BFF_JWT_SECRET', jwtSecret, DEV_JWT_SECRET);
  if (allowedOrigins.length === 0) {
    throw new ConfigError('BFF_ALLOWED_ORIGINS는 프로덕션에서 비어 있을 수 없다.');
  }
  for (const origin of allowedOrigins) {
    if (origin.includes('*')) {
      throw new ConfigError('BFF_ALLOWED_ORIGINS에 와일드카드(*)를 쓸 수 없다.');
    }
    if (!origin.startsWith('https://') || !isBareOrigin(origin)) {
      throw new ConfigError('BFF_ALLOWED_ORIGINS의 모든 항목은 경로 없는 https:// origin이어야 한다.');
    }
  }
}

/** `https://app.example.com`처럼 스킴+호스트(+포트)만 있는지 — CORS·Origin 비교는 정확한 문자열 일치라서. */
function isBareOrigin(value: string): boolean {
  try {
    return new URL(value).origin === value;
  } catch {
    return false;
  }
}

export interface ConfigWarning {
  code: 'TRUSTED_PROXY_HOPS_ZERO' | 'RATE_LIMIT_IN_MEMORY' | 'DATABASE_TLS_DISABLED' | 'REDIS_TLS_DISABLED';
  message: string;
}

/**
 * 프로덕션 배포 실수를 기동 로그(`config_warning`)로 알린다 — 여기 걸리는 설정은 기동은 한다.
 * 기동을 막아야 하는 설정(프록시 홉·Redis 미설정, TLS 강제 위반)은 loadConfig가 먼저 ConfigError로 거부한다.
 */
export function productionConfigWarnings(
  config: Pick<BffConfig, 'isProduction' | 'trustedProxyHops' | 'redisUrl' | 'databaseUrl'>,
): ConfigWarning[] {
  if (!config.isProduction) return [];
  const warnings: ConfigWarning[] = [];
  if (config.trustedProxyHops === 0) {
    warnings.push({
      code: 'TRUSTED_PROXY_HOPS_ZERO',
      message:
        'BFF_TRUSTED_PROXY_HOPS=0 — 클라이언트 IP를 소켓 주소로 판단한다. 로드밸런서·리버스 프록시 뒤라면 모든 사용자가 같은 IP(프록시 IP)로 묶여 IP 기준 레이트 리밋(로그인·가입·리프레시·익명)에 함께 걸린다. 프록시 단 수만큼 설정할 것.',
    });
  }
  const { redisUrl, databaseUrl } = config;
  if (redisUrl === null) {
    warnings.push({
      code: 'RATE_LIMIT_IN_MEMORY',
      message:
        'REDIS_URL 미설정(BFF_SINGLE_INSTANCE=true) — 레이트 리밋을 인스턴스 메모리에서 센다. 인스턴스를 2개 이상으로 늘리면 실효 한도가 N배가 되므로 그 전에 REDIS_URL을 설정할 것.',
    });
  } else if (!redisUrlUsesTls(redisUrl)) {
    warnings.push({
      code: 'REDIS_TLS_DISABLED',
      message:
        'REDIS_URL이 rediss://가 아니다 — 리프레시 세션·레이트 리밋 데이터가 평문으로 오간다. 사설망이 아니면 TLS를 켜고, 강제하려면 BFF_REQUIRE_TLS_BACKENDS=true.',
    });
  }
  if (!databaseUrlRequiresTls(databaseUrl)) {
    warnings.push({
      code: 'DATABASE_TLS_DISABLED',
      message:
        'DATABASE_URL에 sslmode=require|verify-ca|verify-full이 없다 — DB 연결이 평문일 수 있다. 사설망이 아니면 TLS를 켜고, 강제하려면 BFF_REQUIRE_TLS_BACKENDS=true.',
    });
  }
  return warnings;
}

// ── 인증 쿠키 이름 (T052 B) ──
const HOST_COOKIE_PREFIX = '__Host-';
/** 프로덕션 기본값 — `__Host-`는 Secure·Path=/·Domain 없음을 브라우저가 강제해 하위 도메인의 쿠키 덮어쓰기(cookie tossing)를 막는다. */
export const PRODUCTION_ACCESS_COOKIE = '__Host-tooday_at';
export const PRODUCTION_REFRESH_COOKIE = '__Host-tooday_rt';
/** 개발(http) 이름 — 접두사 쿠키는 Secure여야 저장되므로 개발에서는 접두사 없이 쓴다. */
export const DEVELOPMENT_ACCESS_COOKIE = 'tooday_access';
export const DEVELOPMENT_REFRESH_COOKIE = 'tooday_refresh';

interface CookieNames {
  accessCookieName: string;
  refreshCookieName: string;
}

function loadCookieNames(env: Record<string, string | undefined>, isProduction: boolean): CookieNames {
  const access = nonEmpty(env.BFF_ACCESS_COOKIE) ?? (isProduction ? PRODUCTION_ACCESS_COOKIE : DEVELOPMENT_ACCESS_COOKIE);
  const refresh = nonEmpty(env.BFF_REFRESH_COOKIE) ?? (isProduction ? PRODUCTION_REFRESH_COOKIE : DEVELOPMENT_REFRESH_COOKIE);
  for (const [envName, name] of [
    ['BFF_ACCESS_COOKIE', access],
    ['BFF_REFRESH_COOKIE', refresh],
  ] as const) {
    const prefixed = name.startsWith(HOST_COOKIE_PREFIX);
    if (isProduction && !prefixed) {
      throw new ConfigError(`${envName}는 프로덕션에서 ${HOST_COOKIE_PREFIX} 접두사로 시작해야 한다.`);
    }
    if (!isProduction && (prefixed || name.startsWith('__Secure-'))) {
      // 접두사 쿠키는 Secure여야 저장된다 — 개발(http)에서는 브라우저가 조용히 버린다
      throw new ConfigError(`${envName}의 __Host-/__Secure- 접두사는 Secure 쿠키가 필요해 프로덕션에서만 쓸 수 있다.`);
    }
  }
  if (access === refresh) {
    throw new ConfigError('BFF_ACCESS_COOKIE와 BFF_REFRESH_COOKIE는 서로 달라야 한다.');
  }
  return { accessCookieName: access, refreshCookieName: refresh };
}

/** 개발용 이메일 HMAC 기본값 — 프로덕션에서는 거부한다. */
export const DEV_EMAIL_HASH_SECRET = 'tooday-dev-insecure-email-hash-secret-change-me';

function loadEmailHashSecret(env: Record<string, string | undefined>, isProduction: boolean): string {
  const secret = readSecret(env, 'BFF_EMAIL_HASH_SECRET');
  if (!isProduction) return secret ?? DEV_EMAIL_HASH_SECRET;
  if (secret === null) {
    throw new ConfigError('BFF_EMAIL_HASH_SECRET는 프로덕션에서 필수다.');
  }
  assertStrongSecret('BFF_EMAIL_HASH_SECRET', secret, DEV_EMAIL_HASH_SECRET);
  return secret;
}

/**
 * T182: 응답 상한 기본 30초 — HikariCP "Rapid Recovery" 권장(가장 긴 문장의 2~3배 또는 30초 중 긴 쪽).
 * 문장 상한 기본 10초의 3배다.
 */
export const DEFAULT_PG_QUERY_RESPONSE_TIMEOUT_MS = 30 * SECOND_MS;

function loadPgTimeouts(env: Record<string, string | undefined>): PgTimeoutsConfig {
  const statementTimeoutMs = readPositiveNumber(env, 'BFF_PG_STATEMENT_TIMEOUT_MS', 10 * SECOND_MS);
  const queryResponseTimeoutMs = readPositiveNumber(
    env,
    'BFF_PG_QUERY_RESPONSE_TIMEOUT_MS',
    DEFAULT_PG_QUERY_RESPONSE_TIMEOUT_MS,
  );
  if (queryResponseTimeoutMs <= statementTimeoutMs) {
    throw new ConfigError(
      'BFF_PG_QUERY_RESPONSE_TIMEOUT_MS는 BFF_PG_STATEMENT_TIMEOUT_MS보다 커야 한다 (서버가 문장을 끊기 전에 연결을 버리지 않게).',
    );
  }
  return {
    statementTimeoutMs,
    idleInTransactionTimeoutMs: readPositiveNumber(env, 'BFF_PG_IDLE_IN_TX_TIMEOUT_MS', 10 * SECOND_MS),
    connectTimeoutMs: readPositiveNumber(env, 'BFF_PG_CONNECT_TIMEOUT_MS', 5 * SECOND_MS),
    queryResponseTimeoutMs,
    idleTimeoutMs: readPositiveNumber(env, 'BFF_PG_IDLE_TIMEOUT_MS', DEFAULT_PG_IDLE_TIMEOUT_MS),
    maxLifetimeSeconds: readPositiveNumber(env, 'BFF_PG_MAX_LIFETIME_SECONDS', DEFAULT_PG_MAX_LIFETIME_SECONDS),
  };
}

export function loadConfig(env: Record<string, string | undefined> = process.env): BffConfig {
  const nodeEnv = loadNodeEnv(env);
  const isProduction = nodeEnv === 'production';
  const jwtSecret = readSecret(env, 'BFF_JWT_SECRET');
  const allowedOrigins = (env.BFF_ALLOWED_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const databaseUrl = loadDatabaseUrl(env);
  const redisUrl = nonEmpty(env.REDIS_URL);
  if (isProduction) {
    assertProductionConfig({ env, jwtSecret, allowedOrigins, databaseUrl, redisUrl });
  }
  return {
    port: readNonNegativeNumber(env, 'BFF_PORT', 3002),
    allowedOrigins,
    ...loadCookieNames(env, isProduction),
    // ── T051-A ──
    trustedProxyHops: readNonNegativeNumber(env, 'BFF_TRUSTED_PROXY_HOPS', 0),
    rateLimits: loadRateLimits(env),
    sseMaxConnectionsPerUser: readPositiveNumber(env, 'BFF_SSE_MAX_CONNECTIONS_PER_USER', DEFAULT_SSE_MAX_CONNECTIONS_PER_USER),
    sseMaxLifetimeMs: readPositiveNumber(env, 'BFF_SSE_MAX_LIFETIME_MS', DEFAULT_SSE_MAX_LIFETIME_MS),
    emailHashSecret: loadEmailHashSecret(env, isProduction),
    cookieSecure: isProduction,
    jwtSecret: jwtSecret ?? DEV_JWT_SECRET,
    accessTtlMs: readPositiveNumber(env, 'BFF_ACCESS_TTL_MS', 15 * MINUTE_MS),
    refreshIdleTtlMs: readPositiveNumber(env, 'BFF_REFRESH_IDLE_TTL_MS', 14 * DAY_MS),
    refreshAbsoluteTtlMs: readPositiveNumber(env, 'BFF_REFRESH_ABSOLUTE_TTL_MS', 90 * DAY_MS),
    refreshReuseGraceMs: readNonNegativeNumber(env, 'BFF_REFRESH_REUSE_GRACE_MS', 20 * SECOND_MS),
    databaseUrl,
    pgPoolSize: readPositiveNumber(env, 'BFF_PG_POOL_SIZE', 10),
    redisUrl,
    logFormat: loadLogFormat(env),
    logRequests: nodeEnv !== 'test',
    isProduction,
    bodyLimitBytes: readPositiveNumber(env, 'BFF_BODY_LIMIT_BYTES', DEFAULT_BODY_LIMIT_BYTES),
    pgTimeouts: loadPgTimeouts(env),
    quotas: {
      tasksPerUser: readQuota(env, 'BFF_QUOTA_TASKS_PER_USER', DEFAULT_USER_QUOTAS.tasksPerUser),
      projectsPerUser: readQuota(env, 'BFF_QUOTA_PROJECTS_PER_USER', DEFAULT_USER_QUOTAS.projectsPerUser),
    },
    jwtSecretPrevious: readPreviousJwtSecret(env, isProduction, jwtSecret ?? DEV_JWT_SECRET),
    // ── T052 C ──
    passwordHash: {
      concurrency: readPositiveNumber(env, 'BFF_PASSWORD_HASH_CONCURRENCY', DEFAULT_PASSWORD_HASH_LIMITS.concurrency),
      queueLimit: readPositiveNumber(env, 'BFF_PASSWORD_HASH_QUEUE', DEFAULT_PASSWORD_HASH_LIMITS.queueLimit),
    },
    sessionCutoffCacheTtlMs: readSessionCutoffCacheTtl(env),
  };
}

// ── T051-A 레이트 리밋 설정 ──
export interface RateLimitRule {
  /** 윈도 안에서 허용하는 최대 횟수 */
  limit: number;
  /** 고정 윈도 길이(ms) */
  windowMs: number;
}

export const RATE_LIMIT_RULE_NAMES = [
  'loginIp',
  'loginEmailIp',
  'loginEmail',
  'signupIp',
  'refreshIp',
  'reauthUser',
  'trpcUser',
  'trpcAnon',
] as const;
export type RateLimitRuleName = (typeof RATE_LIMIT_RULE_NAMES)[number];
export type RateLimitsConfig = Record<RateLimitRuleName, RateLimitRule>;

/** T051 스펙 기본값 */
export const DEFAULT_RATE_LIMITS: RateLimitsConfig = {
  loginIp: { limit: 20, windowMs: 60 * 1000 },
  /** (이메일, IP) 쌍 — 다른 IP의 공격이 피해자를 잠그지 않게 (스펙 v1.5) */
  loginEmailIp: { limit: 10, windowMs: 15 * 60 * 1000 },
  /** 이메일 단독 — 여러 IP로 분산된 무차별 대입 상한 */
  loginEmail: { limit: 100, windowMs: 15 * 60 * 1000 },
  signupIp: { limit: 5, windowMs: 60 * 60 * 1000 },
  refreshIp: { limit: 60, windowMs: 60 * 1000 },
  /** 비밀번호 재확인(changePassword·deleteAccount) — 사용자당 5회/15분, 공용 버킷 (T051 D) */
  reauthUser: { limit: 5, windowMs: 15 * 60 * 1000 },
  trpcUser: { limit: 600, windowMs: 60 * 1000 },
  trpcAnon: { limit: 300, windowMs: 60 * 1000 },
};

export const DEFAULT_SSE_MAX_CONNECTIONS_PER_USER = 5;
export const DEFAULT_SSE_MAX_LIFETIME_MS = 15 * 60 * 1000;

/** 규칙 이름 → env 접두사 (예: loginIp → BFF_RATE_LIMIT_LOGIN_IP / BFF_RATE_LIMIT_LOGIN_IP_WINDOW_MS) */
function rateLimitEnvPrefix(name: RateLimitRuleName): string {
  return `BFF_RATE_LIMIT_${name.replace(/[A-Z]/g, (ch) => `_${ch}`).toUpperCase()}`;
}

function loadRateLimits(env: Record<string, string | undefined>): RateLimitsConfig {
  const entries = RATE_LIMIT_RULE_NAMES.map((name) => {
    const prefix = rateLimitEnvPrefix(name);
    const fallback = DEFAULT_RATE_LIMITS[name];
    const rule: RateLimitRule = {
      limit: readPositiveNumber(env, prefix, fallback.limit),
      windowMs: readPositiveNumber(env, `${prefix}_WINDOW_MS`, fallback.windowMs),
    };
    return [name, rule] as const;
  });
  return Object.fromEntries(entries) as RateLimitsConfig;
}
