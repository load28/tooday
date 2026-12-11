import type { RedisClient } from 'bun';
import type { RateLimiter, RateLimitResult } from '#bff/platform/rate-limit/ports';

/**
 * INCR + 첫 hit에만 PEXPIRE를 한 스크립트로 묶어 원자적으로 실행한다.
 * (INCR과 PEXPIRE 사이에 프로세스가 죽어 TTL 없는 키가 남는 일을 막는다.)
 * TTL이 없는 키(-1)를 만나면 방어적으로 다시 건다. 반환: { count, pttl }.
 */
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { count, ttl }
`;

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
    const reply = await this.withTimeout(
      this.redis.send('EVAL', [HIT_SCRIPT, '1', `${RATE_LIMIT_KEY_PREFIX}${key}`, String(windowMs)]),
    );
    if (!Array.isArray(reply) || reply.length !== 2) {
      throw new Error('rate limit script returned an unexpected reply');
    }
    const count = Number(reply[0]);
    const ttl = Number(reply[1]);
    if (count <= limit) return { allowed: true, retryAfterMs: 0 };
    return { allowed: false, retryAfterMs: Math.max(1, ttl) };
  }

  private async withTimeout<T>(promise: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`rate limit redis timeout (${this.timeoutMs}ms)`)), this.timeoutMs);
    });
    try {
      return await Promise.race([promise, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
