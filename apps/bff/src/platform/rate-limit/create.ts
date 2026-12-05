import type { Logger } from '@bff/platform/logging';
import { FailoverRateLimiter } from '@bff/platform/rate-limit/failover';
import { MemoryRateLimiter } from '@bff/platform/rate-limit/memory';
import type { RateLimiters } from '@bff/platform/rate-limit/ports';
import { RedisRateLimiter } from '@bff/platform/rate-limit/redis';
import { createRedisClient } from '@bff/platform/redis/client';

const BACKEND_ERROR_LOG_INTERVAL_MS = 60 * 1000;

/**
 * 장애 경고 로그를 intervalMs에 한 번만 내보낸다(스펙 v1.1: 1분 1회) — Redis가 죽으면
 * 모든 요청이 실패하므로 그대로 찍으면 로그가 폭주한다. 그 사이 건너뛴 횟수를 함께 남긴다.
 */
export function throttleBackendErrorLog({
  logger,
  intervalMs = BACKEND_ERROR_LOG_INTERVAL_MS,
  now = Date.now,
}: {
  logger: Pick<Logger, 'warn'>;
  intervalMs?: number;
  now?: () => number;
}): (error: unknown, mode: string) => void {
  let lastLoggedAt = Number.NEGATIVE_INFINITY;
  let suppressed = 0;
  return (error, mode) => {
    const current = now();
    if (current - lastLoggedAt < intervalMs) {
      suppressed += 1;
      return;
    }
    lastLoggedAt = current;
    logger.warn('rate_limit_backend_error', {
      fallback: mode,
      suppressed,
      message: error instanceof Error ? error.message : String(error),
    });
    suppressed = 0;
  };
}

export type RateLimitBackend = 'redis' | 'memory';

export interface RateLimitersBundle {
  limiters: RateLimiters;
  backend: RateLimitBackend;
}

/**
 * 레이트 리밋 백엔드를 고른다 — 리프레시 저장소와 같은 opt-in: REDIS_URL이 있으면 Redis, 없으면 메모리.
 * Redis일 때는 장애 모드별로 감싼다(memory: 메모리로 대체 카운트, open: 허용) + 경고 로그 1분 1회.
 */
export function createRateLimiters({
  redisUrl,
  logger,
  expectedReplicas = 1,
}: {
  redisUrl: string | null;
  logger: Pick<Logger, 'warn'>;
  /** T065: Redis 장애 때 메모리 대체 한도를 나눌 예상 Pod 수 */
  expectedReplicas?: number;
}): RateLimitersBundle {
  if (!redisUrl) {
    const memory = new MemoryRateLimiter();
    return { limiters: { memory, open: memory }, backend: 'memory' };
  }
  const primary = new RedisRateLimiter(createRedisClient(redisUrl));
  const onError = throttleBackendErrorLog({ logger });
  return {
    limiters: {
      memory: new FailoverRateLimiter({
        primary,
        mode: 'memory',
        fallback: new MemoryRateLimiter(),
        onError,
        fallbackLimitDivisor: expectedReplicas,
      }),
      open: new FailoverRateLimiter({ primary, mode: 'open', onError }),
    },
    backend: 'redis',
  };
}
