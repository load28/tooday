import type { RateLimitRuleName, RateLimitsConfig } from '#bff/platform/config/limits';
import type { RateLimiters } from '#bff/platform/rate-limit/ports';
import { RATE_LIMIT_FAILURE_MODES, rateLimitKey } from '#bff/platform/rate-limit/rules';

export type ConsumedRateLimit = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** 규칙 한도를 한 번 소모한다. tRPC 컨텍스트와 tRPC 밖의 주소(T430)가 같은 규칙으로 센다 */
export async function consumeRateLimit({
  rateLimits,
  rateLimiters,
  rule,
  subject,
}: {
  rateLimits: RateLimitsConfig;
  rateLimiters: RateLimiters;
  rule: RateLimitRuleName;
  subject: string;
}): Promise<ConsumedRateLimit> {
  const { limit, windowMs } = rateLimits[rule];
  const result = await rateLimiters[RATE_LIMIT_FAILURE_MODES[rule]].hit(rateLimitKey(rule, subject), limit, windowMs);
  if (result.allowed) return { allowed: true };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(result.retryAfterMs / 1000)) };
}
