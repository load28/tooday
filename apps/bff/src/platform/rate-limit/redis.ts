import type { RedisClient } from 'bun';
import type { RateLimiter, RateLimitResult } from '#bff/platform/rate-limit/ports';
import { redisScript } from '#bff/platform/redis/script';
import { withTimeout } from '#bff/platform/timeout';

/**
 * 세는 것과 만료를 거는 것을 한 스크립트로 묶어 원자적으로 실행한다.
 * (INCR과 PEXPIRE 사이에 프로세스가 죽어 TTL 없는 키가 남는 일을 막는다.)
 * 남은 시간은 언제나 지금의 창 안이다. TTL이 없거나(새 키 포함) 지금의 창보다 길면 지금의 창으로 건다. 반환: { count, pttl }.
 */
const HIT_SCRIPT = redisScript({
  keys: ['counterKey'],
  args: ['windowMs'],
  lua: `
local window = tonumber(windowMs)
local count = redis.call('INCR', counterKey)
local ttl = redis.call('PTTL', counterKey)
if ttl < 0 or ttl > window then
  redis.call('PEXPIRE', counterKey, window)
  ttl = window
end
return { count, ttl }
`,
});

export const RATE_LIMIT_KEY_PREFIX = 'ratelimit:';

/**
 * 명령 응답 대기 상한. Redis가 죽거나 재연결 중이면 클라이언트가 오래 기다릴 수 있어,
 * 이 시간을 넘기면 던져서 FailoverRateLimiter가 장애 모드(메모리 대체/통과)로 처리하게 한다.
 */
export const DEFAULT_REDIS_RATE_LIMIT_TIMEOUT_MS = 250;

/** Redis 고정 윈도 리미터 — 여러 BFF 인스턴스가 카운트를 공유한다. */
export class RedisRateLimiter implements RateLimiter {
  private readonly timeoutMs: number;

  constructor(
    private readonly redis: Pick<RedisClient, 'send'>,
    { timeoutMs = DEFAULT_REDIS_RATE_LIMIT_TIMEOUT_MS }: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = timeoutMs;
  }

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const reply = await withTimeout(
      HIT_SCRIPT.run((command, args) => this.redis.send(command, args), {
        counterKey: `${RATE_LIMIT_KEY_PREFIX}${key}`,
        windowMs,
      }),
      this.timeoutMs,
      () => new Error(`rate limit redis timeout (${this.timeoutMs}ms)`),
    );
    if (!Array.isArray(reply) || reply.length !== 2) {
      throw new Error('rate limit script returned an unexpected reply');
    }
    const count = Number(reply[0]);
    const ttl = Number(reply[1]);
    if (count <= limit) return { allowed: true, retryAfterMs: 0 };
    return { allowed: false, retryAfterMs: Math.max(1, ttl) };
  }
}
