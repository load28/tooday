import type { RateLimitRuleName, RateLimitsConfig } from '#bff/platform/config/limits';
import type { RateLimiters } from '#bff/platform/rate-limit/ports';
import { RATE_LIMIT_FAILURE_MODES, rateLimitKey } from '#bff/platform/rate-limit/rules';

export type ConsumedRateLimit = { allowed: true } | { allowed: false; retryAfterSeconds: number };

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
