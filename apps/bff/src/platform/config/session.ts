import { ConfigError } from '#bff/platform/config-error';
import { type Env, nonEmpty, readInteger } from '#bff/platform/env';
import type { ReadRetryWindow } from '#bff/platform/retry-read';

export interface SessionConfig {
  accessCookieName: string;
  refreshCookieName: string;
  cookieSecure: boolean;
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
  /** sessions_valid_after 캐시 TTL(ms) — Redis·인스턴스 LRU 공통. 상한 30초(v1.1). */
  sessionCutoffCacheTtlMs: number;
  sessionCheckRetry: ReadRetryWindow;
}

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;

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

function loadCookieNames(env: Env, isProduction: boolean): CookieNames {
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

/** 캐시 TTL 기본값이자 상한 — 다른 인스턴스가 옛 cutoff를 읽을 수 있는 최대 시간 (T052 v1.1) */
export const MAX_SESSION_CUTOFF_CACHE_TTL_MS = 30_000;

function readSessionCutoffCacheTtl(env: Env): number {
  const name = 'BFF_SESSION_CUTOFF_CACHE_TTL_MS';
  const value = readInteger(env, name, { fallback: MAX_SESSION_CUTOFF_CACHE_TTL_MS, min: 1 });
  if (value > MAX_SESSION_CUTOFF_CACHE_TTL_MS) {
    throw new ConfigError(
      `${name}는 ${MAX_SESSION_CUTOFF_CACHE_TTL_MS} 이하여야 한다 (비밀번호 변경 뒤 옛 토큰이 통과하는 최대 시간).`,
    );
  }
  return value;
}

export function loadSessionConfig(env: Env, isProduction: boolean): SessionConfig {
  return {
    ...loadCookieNames(env, isProduction),
    cookieSecure: isProduction,
    accessTtlMs: readInteger(env, 'BFF_ACCESS_TTL_MS', { fallback: 15 * MINUTE_MS, min: 1 }),
    refreshIdleTtlMs: readInteger(env, 'BFF_REFRESH_IDLE_TTL_MS', { fallback: 14 * DAY_MS, min: 1 }),
    refreshAbsoluteTtlMs: readInteger(env, 'BFF_REFRESH_ABSOLUTE_TTL_MS', { fallback: 90 * DAY_MS, min: 1 }),
    refreshReuseGraceMs: readInteger(env, 'BFF_REFRESH_REUSE_GRACE_MS', { fallback: 20 * SECOND_MS, min: 0 }),
    sessionCutoffCacheTtlMs: readSessionCutoffCacheTtl(env),
    sessionCheckRetry: { everyMs: SECOND_MS, withinMs: 4 * SECOND_MS },
  };
}
