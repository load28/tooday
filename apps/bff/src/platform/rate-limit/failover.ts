import type { RateLimiter, RateLimitFailureMode, RateLimitResult } from '#bff/platform/rate-limit/ports';

export interface FailoverRateLimiterDeps {
  primary: RateLimiter;
  mode: RateLimitFailureMode;
  /** mode가 'memory'일 때 장애 동안 대신 셀 리미터 */
  fallback?: RateLimiter;
  onError: (error: unknown, mode: RateLimitFailureMode) => void;
  /**
   * T065: 메모리 대체 한도를 이 수로 나눈다(예상 Pod 수). 대체 카운트는 Pod마다 따로라 나누지 않으면
   * Redis 장애 동안 실제 한도가 Pod 수배가 된다. 기본 1.
   */
  fallbackLimitDivisor?: number;
}

/**
 * 1차 리미터(Redis)가 던지면 장애 모드대로 처리한다.
 * - memory: fallback(메모리)으로 대신 센다 → 장애 중에도 로그인 무차별 대입이 막힌다(인스턴스 단위).
 * - open: 허용하고 onError로 경고를 남긴다 → Redis 장애가 전체 API 장애로 번지지 않는다.
 */
export class FailoverRateLimiter implements RateLimiter {
  constructor(private readonly deps: FailoverRateLimiterDeps) {
    if (deps.mode === 'memory' && !deps.fallback) {
      throw new Error("FailoverRateLimiter: mode 'memory'에는 fallback 리미터가 필요하다.");
    }
  }

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    try {
      return await this.deps.primary.hit(key, limit, windowMs);
    } catch (error) {
      this.deps.onError(error, this.deps.mode);
      if (this.deps.mode === 'memory' && this.deps.fallback) {
        const divisor = Math.max(1, this.deps.fallbackLimitDivisor ?? 1);
        return this.deps.fallback.hit(key, Math.max(1, Math.floor(limit / divisor)), windowMs);
      }
      return { allowed: true, retryAfterMs: 0 };
    }
  }
}
