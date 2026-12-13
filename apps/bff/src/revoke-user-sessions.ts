import * as v from 'valibot';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { endUserSessions } from '#bff/modules/auth/end-user-sessions';
import { createRefreshTokenStore } from '#bff/modules/auth/refresh-token-store';
import { CachedSessionCutoffUserStore, createSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { loadConfig } from '#bff/platform/config';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { createLogger } from '#bff/platform/logging';
import { createRedisClient } from '#bff/platform/redis/client';
import { logSecurityEvent } from '#bff/platform/security-events';

const config = loadConfig();
const logger = createLogger(config.logFormat);
const args = v.safeParse(v.strictTuple([v.pipe(v.string(), v.uuid())]), process.argv.slice(2));
if (!args.success) {
  logger.error('revoke_user_sessions_usage', { usage: 'bun run revoke-sessions <USER_ID>' });
  process.exit(1);
}
const [userId] = args.output;

const db = createPostgresDatabase({ url: config.databaseUrl, poolSize: 1, timeouts: config.pgTimeouts });
const redis = config.redisUrl ? createRedisClient(config.redisUrl) : null;
try {
  if (await new SqlUserReader(db).findById(userId)) {
    await endUserSessions({
      users: new CachedSessionCutoffUserStore(
        new SqlUserStore(db),
        createSessionCutoffCache({ redis, ttlMs: config.sessionCutoffCacheTtlMs }),
        { logger },
      ),
      refreshTokens: createRefreshTokenStore({
        redis,
        db,
        idleTtlMs: config.refreshIdleTtlMs,
        absoluteTtlMs: config.refreshAbsoluteTtlMs,
        reuseGraceMs: config.refreshReuseGraceMs,
      }).store,
      userId,
    });
    logSecurityEvent(logger, 'auth_sessions_revoked_by_operator', { userId });
  } else {
    logger.error('revoke_user_sessions_user_not_found', { userId });
    process.exitCode = 1;
  }
} catch (error) {
  logger.error('revoke_user_sessions_failed', { userId, message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  redis?.close();
  await db.destroy();
}
