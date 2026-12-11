import type { LogFormat } from '#bff/platform/logging';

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
  /** NODE_ENV === 'production'. HSTS 등 프로덕션 전용 방어를 켠다. */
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

  // --- 쿠키 접두사 전환 (T052 B) ---
  /**
   * 전환기 옛 액세스·리프레시 쿠키 이름(접두사 없는 이름). 읽기 폴백과 제거에만 쓰고 새로 쓰지 않는다.
   * 개발(이름 그대로)이나 테스트 설정에서는 null/생략.
   */
  legacyAccessCookieName?: string | null;
  legacyRefreshCookieName?: string | null;
  /**
   * 옛 이름 쿠키를 인증(컨텍스트·SSE)에 읽을지 (T052 B). 기본 true.
   * false여도 로그아웃·회전 때 옛 이름 제거와 CSRF 쿠키 존재 판별에는 옛 이름을 쓴다.
   */
  legacyCookieFallback: boolean;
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
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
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
  const url = nonEmpty(env.DATABASE_URL);
  if (url) return url;
  if (env.NODE_ENV === 'production') throw new ConfigError('DATABASE_URL은 프로덕션에서 필수다.');
  return DEV_DATABASE_URL;
}
const MIN_JWT_SECRET_BYTES = 32;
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
  const previous = env.BFF_JWT_SECRET_PREVIOUS?.trim();
  if (!previous) return null;
  if (previous === currentSecret) {
    throw new ConfigError('BFF_JWT_SECRET_PREVIOUS가 BFF_JWT_SECRET와 같다. 회전하려면 서로 다른 키여야 한다.');
  }
  if (isProduction) {
    if (previous === DEV_JWT_SECRET) {
      throw new ConfigError('BFF_JWT_SECRET_PREVIOUS에 개발용 기본값을 쓸 수 없다.');
    }
    if (new TextEncoder().encode(previous).byteLength < MIN_JWT_SECRET_BYTES) {
      throw new ConfigError(`BFF_JWT_SECRET_PREVIOUS는 ${MIN_JWT_SECRET_BYTES}바이트 이상이어야 한다.`);
    }
  }
  return previous;
}

const SECOND_MS = 1000;

/** 설정 오류 — 어떤 env가 문제인지만 알리고 값은 절대 메시지에 넣지 않는다. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** 숫자 env 파싱 — 비어 있으면 기본값, NaN·Infinity·음수면 기동 실패. */
export function readNonNegativeNumber(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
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
  const raw = env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === '') return fallback;
  if (raw === 'false') return false;
  if (raw === 'true') return true;
  throw new ConfigError(`${name}는 true 또는 false여야 한다.`);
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
}: {
  env: Record<string, string | undefined>;
  jwtSecret: string;
  allowedOrigins: string[];
  databaseUrl: string | undefined;
}): void {
  if (!databaseUrl) {
    // 미설정이면 개발 기본값(로컬 docker PostgreSQL)으로 조용히 붙으려 한다
    throw new ConfigError('DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다).');
  }
  // T052 B: 프록시 홉 미설정을 0으로 넘겨짚으면 LB 뒤에서 모든 사용자가 LB IP 하나로 묶여
  // IP 한도를 나눠 쓴다(한 사람이 전체 로그인을 막을 수 있다). 직접 노출 배포는 0을 명시한다.
  if (nonEmpty(env.BFF_TRUSTED_PROXY_HOPS) === null) {
    throw new ConfigError('BFF_TRUSTED_PROXY_HOPS는 프로덕션에서 필수다 (프록시·LB 뒤면 그 단 수, 직접 노출이면 0을 명시한다).');
  }
  // T052 B: Redis 없이 여러 인스턴스가 뜨면 모든 한도가 인스턴스 수만큼 늘어난다.
  const redisUrl = nonEmpty(env.REDIS_URL);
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
  if (!jwtSecret) {
    throw new ConfigError('BFF_JWT_SECRET는 프로덕션에서 필수다 (액세스 토큰 서명 키).');
  }
  if (jwtSecret === DEV_JWT_SECRET) {
    throw new ConfigError('BFF_JWT_SECRET에 개발용 기본값을 쓸 수 없다.');
  }
  if (new TextEncoder().encode(jwtSecret).byteLength < MIN_JWT_SECRET_BYTES) {
    throw new ConfigError(`BFF_JWT_SECRET는 ${MIN_JWT_SECRET_BYTES}바이트 이상이어야 한다.`);
  }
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
  code:
    | 'TRUSTED_PROXY_HOPS_ZERO'
    | 'RATE_LIMIT_IN_MEMORY'
    | 'DATABASE_TLS_DISABLED'
    | 'REDIS_TLS_DISABLED'
    | 'LEGACY_COOKIE_FALLBACK_ENABLED';
  message: string;
}

/**
 * 프로덕션 배포 실수를 기동 로그(`config_warning`)로 알린다 — 여기 걸리는 설정은 기동은 한다.
 * 기동을 막아야 하는 설정(프록시 홉·Redis 미설정, TLS 강제 위반)은 loadConfig가 먼저 ConfigError로 거부한다.
 */
export function productionConfigWarnings(env: Record<string, string | undefined> = process.env): ConfigWarning[] {
  if (env.NODE_ENV !== 'production') return [];
  const warnings: ConfigWarning[] = [];
  if (readNonNegativeNumber(env, 'BFF_TRUSTED_PROXY_HOPS', 0) === 0) {
    warnings.push({
      code: 'TRUSTED_PROXY_HOPS_ZERO',
      message:
        'BFF_TRUSTED_PROXY_HOPS=0 — 클라이언트 IP를 소켓 주소로 판단한다. 로드밸런서·리버스 프록시 뒤라면 모든 사용자가 같은 IP(프록시 IP)로 묶여 IP 기준 레이트 리밋(로그인·가입·리프레시·익명)에 함께 걸린다. 프록시 단 수만큼 설정할 것.',
    });
  }
  const redisUrl = nonEmpty(env.REDIS_URL);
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
  const databaseUrl = nonEmpty(env.DATABASE_URL);
  if (databaseUrl !== null && !databaseUrlRequiresTls(databaseUrl)) {
    warnings.push({
      code: 'DATABASE_TLS_DISABLED',
      message:
        'DATABASE_URL에 sslmode=require|verify-ca|verify-full이 없다 — DB 연결이 평문일 수 있다. 사설망이 아니면 TLS를 켜고, 강제하려면 BFF_REQUIRE_TLS_BACKENDS=true.',
    });
  }
  // 기본 true — 전환기 기존 세션을 유지한다. 리프레시 절대 수명(기본 90일)이 지나면 false로 끈다.
  if (readBooleanFlag(env, 'BFF_LEGACY_COOKIE_FALLBACK', true)) {
    warnings.push({
      code: 'LEGACY_COOKIE_FALLBACK_ENABLED',
      message:
        'BFF_LEGACY_COOKIE_FALLBACK이 켜져 있다 — 접두사 없는 옛 이름 쿠키(tooday_access/tooday_refresh)를 인증에 읽는다. 하위 도메인이 심은 옛 이름 쿠키로 세션이 고정될 수 있으니, 리프레시 토큰 수명(기본 90일)이 지난 뒤 BFF_LEGACY_COOKIE_FALLBACK=false로 끈다.',
    });
  }
  return warnings;
}

// ── 인증 쿠키 이름 (T052 B) ──
const HOST_COOKIE_PREFIX = '__Host-';
/** 프로덕션 기본값 — `__Host-`는 Secure·Path=/·Domain 없음을 브라우저가 강제해 하위 도메인의 쿠키 덮어쓰기(cookie tossing)를 막는다. */
export const PRODUCTION_ACCESS_COOKIE = '__Host-tooday_at';
export const PRODUCTION_REFRESH_COOKIE = '__Host-tooday_rt';
/** 개발(http) 이름이자 T051까지의 프로덕션 이름 — 전환기에는 읽기 폴백·제거 대상으로만 남는다. */
export const LEGACY_ACCESS_COOKIE = 'tooday_access';
export const LEGACY_REFRESH_COOKIE = 'tooday_refresh';

interface CookieNames {
  accessCookieName: string;
  refreshCookieName: string;
  legacyAccessCookieName: string | null;
  legacyRefreshCookieName: string | null;
  legacyCookieFallback: boolean;
}

function loadCookieNames(env: Record<string, string | undefined>, isProduction: boolean): CookieNames {
  const access = nonEmpty(env.BFF_ACCESS_COOKIE) ?? (isProduction ? PRODUCTION_ACCESS_COOKIE : LEGACY_ACCESS_COOKIE);
  const refresh = nonEmpty(env.BFF_REFRESH_COOKIE) ?? (isProduction ? PRODUCTION_REFRESH_COOKIE : LEGACY_REFRESH_COOKIE);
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
  return {
    accessCookieName: access,
    refreshCookieName: refresh,
    // 제거·CSRF 판별용 이름은 플래그와 무관하게 프로덕션에 남긴다
    legacyAccessCookieName: isProduction ? LEGACY_ACCESS_COOKIE : null,
    legacyRefreshCookieName: isProduction ? LEGACY_REFRESH_COOKIE : null,
    legacyCookieFallback: readBooleanFlag(env, 'BFF_LEGACY_COOKIE_FALLBACK', true),
  };
}

/** 개발용 이메일 HMAC 기본값 — 프로덕션에서는 거부한다. */
export const DEV_EMAIL_HASH_SECRET = 'tooday-dev-insecure-email-hash-secret-change-me';
/** B의 JWT 시크릿과 같은 32바이트 하한. */
export const MIN_EMAIL_HASH_SECRET_BYTES = 32;

function loadEmailHashSecret(env: Record<string, string | undefined>, isProduction: boolean): string {
  const raw = env.BFF_EMAIL_HASH_SECRET ?? '';
  if (!isProduction) return raw || DEV_EMAIL_HASH_SECRET;
  if (!raw) {
    throw new ConfigError('BFF_EMAIL_HASH_SECRET는 프로덕션에서 필수다.');
  }
  if (raw === DEV_EMAIL_HASH_SECRET) {
    throw new ConfigError('BFF_EMAIL_HASH_SECRET에 개발용 기본값을 쓸 수 없다.');
  }
  if (new TextEncoder().encode(raw).byteLength < MIN_EMAIL_HASH_SECRET_BYTES) {
    throw new ConfigError(`BFF_EMAIL_HASH_SECRET는 ${MIN_EMAIL_HASH_SECRET_BYTES}바이트 이상이어야 한다.`);
  }
  return raw;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): BffConfig {
  const isProduction = env.NODE_ENV === 'production';
  const jwtSecret = env.BFF_JWT_SECRET ?? '';
  const allowedOrigins = (env.BFF_ALLOWED_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (isProduction) {
    assertProductionConfig({ env, jwtSecret, allowedOrigins, databaseUrl: env.DATABASE_URL });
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
    jwtSecret: jwtSecret || DEV_JWT_SECRET,
    accessTtlMs: readPositiveNumber(env, 'BFF_ACCESS_TTL_MS', 15 * MINUTE_MS),
    refreshIdleTtlMs: readPositiveNumber(env, 'BFF_REFRESH_IDLE_TTL_MS', 14 * DAY_MS),
    refreshAbsoluteTtlMs: readPositiveNumber(env, 'BFF_REFRESH_ABSOLUTE_TTL_MS', 90 * DAY_MS),
    refreshReuseGraceMs: readNonNegativeNumber(env, 'BFF_REFRESH_REUSE_GRACE_MS', 20 * SECOND_MS),
    databaseUrl: nonEmpty(env.DATABASE_URL) ?? DEV_DATABASE_URL,
    pgPoolSize: readPositiveNumber(env, 'BFF_PG_POOL_SIZE', 10),
    redisUrl: env.REDIS_URL ?? null,
    logFormat:
      env.BFF_LOG_FORMAT === 'json' || env.BFF_LOG_FORMAT === 'pretty' ? env.BFF_LOG_FORMAT : isProduction ? 'json' : 'pretty',
    logRequests: env.NODE_ENV !== 'test',
    isProduction,
    bodyLimitBytes: readPositiveNumber(env, 'BFF_BODY_LIMIT_BYTES', DEFAULT_BODY_LIMIT_BYTES),
    pgTimeouts: {
      statementTimeoutMs: readPositiveNumber(env, 'BFF_PG_STATEMENT_TIMEOUT_MS', 10 * SECOND_MS),
      idleInTransactionTimeoutMs: readPositiveNumber(env, 'BFF_PG_IDLE_IN_TX_TIMEOUT_MS', 10 * SECOND_MS),
      connectTimeoutMs: readPositiveNumber(env, 'BFF_PG_CONNECT_TIMEOUT_MS', 5 * SECOND_MS),
      idleTimeoutMs: readPositiveNumber(env, 'BFF_PG_IDLE_TIMEOUT_MS', DEFAULT_PG_IDLE_TIMEOUT_MS),
      maxLifetimeSeconds: readPositiveNumber(env, 'BFF_PG_MAX_LIFETIME_SECONDS', DEFAULT_PG_MAX_LIFETIME_SECONDS),
    },
    quotas: {
      tasksPerUser: readQuota(env, 'BFF_QUOTA_TASKS_PER_USER', DEFAULT_USER_QUOTAS.tasksPerUser),
      projectsPerUser: readQuota(env, 'BFF_QUOTA_PROJECTS_PER_USER', DEFAULT_USER_QUOTAS.projectsPerUser),
    },
    jwtSecretPrevious: readPreviousJwtSecret(env, isProduction, jwtSecret || DEV_JWT_SECRET),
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
