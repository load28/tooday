/** 한 번의 hit 결과. 거부되면 retryAfterMs 뒤에 윈도가 풀린다(허용이면 0). */
export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
}

/**
 * 레이트 리밋 포트 — 고정 윈도 카운터.
 * key의 windowMs 윈도 안에서 limit번까지 허용하고, 그 뒤 hit은 윈도가 끝날 때까지 거부한다.
 * 거부된 hit도 카운트에 포함된다(남용이 계속되면 윈도 끝까지 계속 막힌다).
 */
export interface RateLimiter {
  hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult>;
}

/**
 * 백엔드(Redis) 장애 시 동작.
 * - 'memory': 인스턴스 로컬 메모리 카운터로 대신 센다 — 로그인·가입처럼 막힘이 보안에 직결되는 규칙.
 * - 'open': 허용(fail-open) + warn 로그 — 일반 tRPC처럼 가용성이 더 중요한 규칙.
 */
export type RateLimitFailureMode = 'memory' | 'open';

/** 장애 모드별 리미터 묶음. Redis가 없으면 둘 다 같은 메모리 리미터다. */
export type RateLimiters = Record<RateLimitFailureMode, RateLimiter>;
