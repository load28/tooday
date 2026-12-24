import type { RedisClient } from 'bun';
import type { SessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/cache';
import { LruSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/lru-cache';
import { RedisSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/redis-cache';

export { CachedSessionCutoffUserStore } from '#bff/modules/auth/session-cutoff-cache/cached-user-store';
export { RedisSessionCutoffCache };

export function createSessionCutoffCache({ redis, ttlMs }: { redis: RedisClient | null; ttlMs: number }): SessionCutoffCache {
  return redis ? new RedisSessionCutoffCache(redis, ttlMs) : new LruSessionCutoffCache({ ttlMs });
}
