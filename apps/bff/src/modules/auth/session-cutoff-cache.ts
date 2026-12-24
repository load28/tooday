import type { RedisClient } from 'bun';
import type { SessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/cache';
import { LruSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/lru-cache';
import { RedisSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/redis-cache';
import type { SessionConfig } from '#bff/platform/config/session';

export { CachedSessionCutoffUserStore } from '#bff/modules/auth/session-cutoff-cache/cached-user-store';
export { RedisSessionCutoffCache };

export function createSessionCutoffCache(
  { sessionCutoffCacheTtlMs }: Pick<SessionConfig, 'sessionCutoffCacheTtlMs'>,
  { redis }: { redis: RedisClient | null },
): SessionCutoffCache {
  return redis
    ? new RedisSessionCutoffCache(redis, sessionCutoffCacheTtlMs)
    : new LruSessionCutoffCache({ ttlMs: sessionCutoffCacheTtlMs });
}
