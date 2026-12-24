import * as v from 'valibot';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { endUserSessions } from '#bff/modules/auth/end-user-sessions';
import { createRefreshTokenStore } from '#bff/modules/auth/refresh-token-store';
import { CachedSessionCutoffUserStore, createSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { loadConfig } from '#bff/platform/config';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { errorMessage } from '#bff/platform/logging';
import { startProcessLogger } from '#bff/platform/process-start';
import { createRedisClient } from '#bff/platform/redis/client';
import { logSecurityEvent } from '#bff/platform/security-events';

const ALL_USERS = '--all-users';

const logger = startProcessLogger();
const config = loadConfig();
const args = v.safeParse(
  v.union([v.strictTuple([v.pipe(v.string(), v.uuid())]), v.strictTuple([v.literal(ALL_USERS)])]),
  process.argv.slice(2),
);
if (!args.success) {
  logger.error('revoke_user_sessions_usage', { usage: `bun run revoke-sessions <USER_ID> | ${ALL_USERS}` });
  process.exit(1);
}
const [target] = args.output;

const db = createPostgresDatabase({ url: config.databaseUrl, poolSize: 1, timeouts: config.pgTimeouts, logger });
const redis = config.redisUrl ? createRedisClient(config.redisUrl, { name: 'revoke-sessions', logger }) : null;
const userReader = new SqlUserReader(db);
const users = new CachedSessionCutoffUserStore(
  new SqlUserStore(db),
  createSessionCutoffCache({ redis, ttlMs: config.sessionCutoffCacheTtlMs }),
  { logger },
);
const { store: refreshTokens } = createRefreshTokenStore({
  redis,
  db,
  idleTtlMs: config.refreshIdleTtlMs,
  absoluteTtlMs: config.refreshAbsoluteTtlMs,
  reuseGraceMs: config.refreshReuseGraceMs,
});

function failed(event: string, fields: Record<string, string | number>, error: unknown): void {
  logger.error(event, { ...fields, message: errorMessage(error) });
  process.exitCode = 1;
}

async function revokeOneUser(targetId: string): Promise<void> {
  try {
    const user = await userReader.findById(targetId);
    if (!user) {
      logger.error('revoke_user_sessions_user_not_found', { userId: targetId });
      process.exitCode = 1;
      return;
    }
    await endUserSessions({
      users,
      revokeSessions: () => refreshTokens.revokeAllForUser(user.id),
      userId: user.id,
      event: 'auth_sessions_revoked_by_operator',
      requestId: null,
    });
    logSecurityEvent(logger, 'auth_sessions_revoked_by_operator', { userId: user.id });
  } catch (error) {
    failed('revoke_user_sessions_failed', { userId: targetId }, error);
  }
}

async function revokeAllUsers(): Promise<void> {
  try {
    await refreshTokens.revokeAll();
    logSecurityEvent(logger, 'auth_all_sessions_revoked_by_operator');
  } catch (error) {
    failed('revoke_all_sessions_failed', {}, error);
  }
}

try {
  await (target === ALL_USERS ? revokeAllUsers() : revokeOneUser(target));
} finally {
  redis?.close();
  await db.destroy();
}
