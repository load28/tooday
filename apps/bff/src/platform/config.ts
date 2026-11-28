import type { LogFormat } from '@bff/platform/logging';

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
  /** PostgreSQL 연결 문자열. 미설정이면 임베디드 PGlite(개발·테스트)로 동작한다. */
  databaseUrl: string | null;
  /** PGlite 데이터 디렉토리 — 'memory://'는 인메모리 */
  pgliteDataDir: string;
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
}

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEV_JWT_SECRET = 'tooday-dev-insecure-jwt-secret-change-me';
/** 개발용 이메일 HMAC 기본값 — 프로덕션에서는 거부한다. */
export const DEV_EMAIL_HASH_SECRET = 'tooday-dev-insecure-email-hash-secret-change-me';
/** B와 같은 32바이트 하한. 통합 전에는 A 블록에서만 쓴다. */
export const MIN_EMAIL_HASH_SECRET_BYTES = 32;

function loadEmailHashSecret(env: Record<string, string | undefined>, isProduction: boolean): string {
  const raw = env.BFF_EMAIL_HASH_SECRET ?? '';
  if (!isProduction) return raw || DEV_EMAIL_HASH_SECRET;
  if (!raw) {
    throw new Error('BFF_EMAIL_HASH_SECRET는 프로덕션에서 필수다.');
  }
  if (raw === DEV_EMAIL_HASH_SECRET) {
    throw new Error('BFF_EMAIL_HASH_SECRET에 개발용 기본값을 쓸 수 없다.');
  }
  if (new TextEncoder().encode(raw).byteLength < MIN_EMAIL_HASH_SECRET_BYTES) {
    throw new Error(`BFF_EMAIL_HASH_SECRET는 ${MIN_EMAIL_HASH_SECRET_BYTES}바이트 이상이어야 한다.`);
  }
  return raw;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): BffConfig {
  const isProduction = env.NODE_ENV === 'production';
  const jwtSecret = env.BFF_JWT_SECRET ?? '';
  if (isProduction && !jwtSecret) {
    throw new Error('BFF_JWT_SECRET는 프로덕션에서 필수다 (액세스 토큰 서명 키).');
  }
  return {
    port: Number(env.BFF_PORT ?? 3002),
    allowedOrigins: (env.BFF_ALLOWED_ORIGINS ?? 'http://localhost:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    accessCookieName: env.BFF_ACCESS_COOKIE ?? 'tooday_access',
    refreshCookieName: env.BFF_REFRESH_COOKIE ?? 'tooday_refresh',
    // ── T051-A ──
    trustedProxyHops: Number(env.BFF_TRUSTED_PROXY_HOPS ?? 0),
    rateLimits: loadRateLimits(env),
    sseMaxConnectionsPerUser: Number(env.BFF_SSE_MAX_CONNECTIONS_PER_USER ?? DEFAULT_SSE_MAX_CONNECTIONS_PER_USER),
    sseMaxLifetimeMs: Number(env.BFF_SSE_MAX_LIFETIME_MS ?? DEFAULT_SSE_MAX_LIFETIME_MS),
    emailHashSecret: loadEmailHashSecret(env, isProduction),
    cookieSecure: isProduction,
    jwtSecret: jwtSecret || DEV_JWT_SECRET,
    accessTtlMs: Number(env.BFF_ACCESS_TTL_MS ?? 15 * MINUTE_MS),
    refreshIdleTtlMs: Number(env.BFF_REFRESH_IDLE_TTL_MS ?? 14 * DAY_MS),
    refreshAbsoluteTtlMs: Number(env.BFF_REFRESH_ABSOLUTE_TTL_MS ?? 90 * DAY_MS),
    databaseUrl: env.DATABASE_URL ?? null,
    pgliteDataDir: env.BFF_PGLITE_DIR ?? '.data/pglite',
    pgPoolSize: Number(env.BFF_PG_POOL_SIZE ?? 10),
    redisUrl: env.REDIS_URL ?? null,
    logFormat:
      env.BFF_LOG_FORMAT === 'json' || env.BFF_LOG_FORMAT === 'pretty' ? env.BFF_LOG_FORMAT : isProduction ? 'json' : 'pretty',
    logRequests: env.NODE_ENV !== 'test',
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
      limit: Number(env[prefix] ?? fallback.limit),
      windowMs: Number(env[`${prefix}_WINDOW_MS`] ?? fallback.windowMs),
    };
    return [name, rule] as const;
  });
  return Object.fromEntries(entries) as RateLimitsConfig;
}
