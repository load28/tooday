import type { RedisClient } from 'bun';
import { createThrottledWarn } from '#bff/platform/log-throttle';
import { errorMessage, type Logger } from '#bff/platform/logging';
import { FailoverRateLimiter } from '#bff/platform/rate-limit/failover';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import type { RateLimiters } from '#bff/platform/rate-limit/ports';
import { RedisRateLimiter } from '#bff/platform/rate-limit/redis';
import type { RuntimeConfig } from '#bff/platform/runtime-config';

/**
 * 장애 경고 로그를 1분에 한 번만 내보낸다(스펙 v1.1: 1분 1회) — Redis가 죽으면
 * 모든 요청이 실패하므로 그대로 찍으면 로그가 폭주한다. 그 사이 건너뛴 횟수를 함께 남긴다.
 */
export function throttleBackendErrorLog({
  logger,
  now,
}: {
  logger: Pick<Logger, 'warn'>;
  now?: () => number;
}): (error: unknown, mode: string) => void {
  const warn = createThrottledWarn<'rate_limit_backend_error'>({ logger, now });
  return (error, mode) =>
    warn('rate_limit_backend_error', {
      fallback: mode,
      message: errorMessage(error),
    });
}

export type RateLimitBackend = 'redis' | 'memory';

export interface RateLimitersBundle {
  limiters: RateLimiters;
  backend: RateLimitBackend;
}

/**
 * 레이트 리밋 백엔드를 고른다 — 리프레시 저장소와 같은 opt-in: Redis 연결이 있으면 Redis, 없으면 메모리.
 * Redis일 때는 장애 모드별로 감싼다(memory: 메모리로 대체 카운트, open: 허용) + 경고 로그 1분 1회.
 * 연결은 만든 쪽(앱 시작점)이 닫는다(T179).
 */
export function createRateLimiters(
  { expectedReplicas }: Pick<RuntimeConfig, 'expectedReplicas'>,
  { redis, logger }: { redis: Pick<RedisClient, 'send'> | null; logger: Pick<Logger, 'warn'> },
): RateLimitersBundle {
  if (!redis) {
    const memory = new MemoryRateLimiter();
    return { limiters: { memory, open: memory }, backend: 'memory' };
  }
  const primary = new RedisRateLimiter(redis);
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
