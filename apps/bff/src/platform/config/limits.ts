import { type Env, readInteger } from '#bff/platform/env';
import { SAFE_INTEGER, TIMER_MS } from '#bff/platform/number-limits';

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
  'webTicketUser',
  'webSessionIp',
  'trpcUser',
  'trpcAnon',
] as const;
export type RateLimitRuleName = (typeof RATE_LIMIT_RULE_NAMES)[number];
export type RateLimitsConfig = Record<RateLimitRuleName, RateLimitRule>;

export interface PasswordHashLimits {
  /** 동시에 돌 수 있는 해시·검증 수 (BFF_PASSWORD_HASH_CONCURRENCY) */
  concurrency: number;
  /** 기다릴 수 있는 해시·검증 수 (BFF_PASSWORD_HASH_QUEUE) — 넘으면 즉시 503 */
  queueLimit: number;
}

export interface UserQuotas {
  tasksPerUser: number;
  projectsPerUser: number;
}

export interface LimitsConfig {
  /** 레이트 리밋 규칙별 한도(고정 윈도). */
  rateLimits: RateLimitsConfig;
  /** SSE(/sync/events) 사용자당 동시 연결 상한 — 인스턴스 로컬 카운트. */
  sseMaxConnectionsPerUser: number;
  sseMaxConnections: number;
  /** SSE 연결 최대 수명(ms) — 지나면 서버가 닫고 클라이언트가 재인증하며 다시 붙는다(스펙 v1.2: 15분). */
  sseMaxLifetimeMs: number;
  readsPerUser: number;
  /** 삭제되지 않은 태스크·프로젝트 최대 개수. 넘는 생성은 QUOTA_EXCEEDED(422). */
  quotas: UserQuotas;
  /** argon2 해시·검증 동시성 제한(인스턴스 로컬). 대기열이 차면 SERVER_BUSY(503). */
  passwordHash: PasswordHashLimits;
}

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
  /** 앱 세션의 WebView 표 발급 — 사용자당 10회/10분 (T429). 표는 처음 로그인과 session.renew 때만 받는다 */
  webTicketUser: { limit: 10, windowMs: 10 * 60 * 1000 },
  /** 표로 웹 세션을 만드는 주소 — IP당 30회/1분 (T430). 표를 맞히는 것이 아니라 저장소에 묻는 양을 막는다 */
  webSessionIp: { limit: 30, windowMs: 60 * 1000 },
  trpcUser: { limit: 600, windowMs: 60 * 1000 },
  trpcAnon: { limit: 300, windowMs: 60 * 1000 },
};

export const DEFAULT_SSE_MAX_CONNECTIONS_PER_USER = 5;
export const DEFAULT_SSE_MAX_CONNECTIONS = 10_000;
export const DEFAULT_SSE_MAX_LIFETIME_MS = 15 * 60 * 1000;
export const DEFAULT_READS_PER_USER = 2;
export const DEFAULT_USER_QUOTAS: UserQuotas = { tasksPerUser: 10_000, projectsPerUser: 200 };
export const DEFAULT_PASSWORD_HASH_LIMITS: PasswordHashLimits = { concurrency: 4, queueLimit: 64 };

/** 규칙 이름 → env 접두사 (예: loginIp → BFF_RATE_LIMIT_LOGIN_IP / BFF_RATE_LIMIT_LOGIN_IP_WINDOW_MS) */
function rateLimitEnvPrefix(name: RateLimitRuleName): string {
  return `BFF_RATE_LIMIT_${name.replace(/[A-Z]/g, (ch) => `_${ch}`).toUpperCase()}`;
}

function loadRateLimits(env: Env): RateLimitsConfig {
  const entries = RATE_LIMIT_RULE_NAMES.map((name) => {
    const prefix = rateLimitEnvPrefix(name);
    const fallback = DEFAULT_RATE_LIMITS[name];
    const rule: RateLimitRule = {
      limit: readInteger(env, prefix, { fallback: fallback.limit, min: 1, max: SAFE_INTEGER }),
      windowMs: readInteger(env, `${prefix}_WINDOW_MS`, { fallback: fallback.windowMs, min: 1, max: SAFE_INTEGER }),
    };
    return [name, rule] as const;
  });
  return Object.fromEntries(entries) as RateLimitsConfig;
}

export function loadLimitsConfig(env: Env): LimitsConfig {
  return {
    rateLimits: loadRateLimits(env),
    sseMaxConnectionsPerUser: readInteger(env, 'BFF_SSE_MAX_CONNECTIONS_PER_USER', {
      fallback: DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
      min: 1,
      max: SAFE_INTEGER,
    }),
    sseMaxConnections: readInteger(env, 'BFF_SSE_MAX_CONNECTIONS', {
      fallback: DEFAULT_SSE_MAX_CONNECTIONS,
      min: 1,
      max: SAFE_INTEGER,
    }),
    sseMaxLifetimeMs: readInteger(env, 'BFF_SSE_MAX_LIFETIME_MS', {
      fallback: DEFAULT_SSE_MAX_LIFETIME_MS,
      min: 1,
      max: TIMER_MS,
    }),
    readsPerUser: readInteger(env, 'BFF_READS_PER_USER', { fallback: DEFAULT_READS_PER_USER, min: 1, max: SAFE_INTEGER }),
    quotas: {
      tasksPerUser: readInteger(env, 'BFF_QUOTA_TASKS_PER_USER', {
        fallback: DEFAULT_USER_QUOTAS.tasksPerUser,
        min: 1,
        max: SAFE_INTEGER,
      }),
      projectsPerUser: readInteger(env, 'BFF_QUOTA_PROJECTS_PER_USER', {
        fallback: DEFAULT_USER_QUOTAS.projectsPerUser,
        min: 1,
        max: SAFE_INTEGER,
      }),
    },
    passwordHash: {
      concurrency: readInteger(env, 'BFF_PASSWORD_HASH_CONCURRENCY', {
        fallback: DEFAULT_PASSWORD_HASH_LIMITS.concurrency,
        min: 1,
        max: SAFE_INTEGER,
      }),
      queueLimit: readInteger(env, 'BFF_PASSWORD_HASH_QUEUE', {
        fallback: DEFAULT_PASSWORD_HASH_LIMITS.queueLimit,
        min: 1,
        max: SAFE_INTEGER,
      }),
    },
  };
}
