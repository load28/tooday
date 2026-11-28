import { createApp } from '@bff/app';
import { createAccessTokenService } from '@bff/modules/auth/access-token';
import { SqlUserStore } from '@bff/modules/auth/adapters/sql';
import { createBoundedPasswordHasher } from '@bff/modules/auth/password';
import { createRefreshTokenStore } from '@bff/modules/auth/refresh-token-store';
import { startRefreshTokenSweep } from '@bff/modules/auth/refresh-token-sweeper';
import {
  CachedSessionCutoffUserStore,
  LruSessionCutoffCache,
  RedisSessionCutoffCache,
} from '@bff/modules/auth/session-cutoff-cache';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '@bff/modules/task/adapters/sql';
import { startTombstoneSweep } from '@bff/modules/task/tombstone-sweeper';
import { SqlUserReader } from '@bff/modules/user/adapters/sql';
import { loadConfig, productionConfigWarnings } from '@bff/platform/config';
import { migrateToLatest } from '@bff/platform/db/migrate';
import { createPgliteDatabase } from '@bff/platform/db/pglite';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '@bff/platform/db/postgres';
import { createLogger } from '@bff/platform/logging';
import { createRateLimiters } from '@bff/platform/rate-limit/create';
import { createSyncBroker } from '@bff/platform/redis-sync-broker';
import { RedisClient } from 'bun';

const config = loadConfig();
const logger = createLogger(config.logFormat);
for (const warning of productionConfigWarnings()) {
  logger.warn('config_warning', { code: warning.code, detail: warning.message });
}

const db = config.databaseUrl
  ? createPostgresDatabase({ url: config.databaseUrl, poolSize: config.pgPoolSize, timeouts: config.pgTimeouts })
  : await createPgliteDatabase(config.pgliteDataDir);
// Postgres 마이그레이션은 statement_timeout 없는 별도 연결로 돌린다(요청 풀 타임아웃 10초에 DDL이 끊기지 않게).
const migrationDb = config.databaseUrl
  ? createPostgresMigrationDatabase({ url: config.databaseUrl, timeouts: config.pgTimeouts })
  : db;
const { applied } = await migrateToLatest(migrationDb).finally(async () => {
  if (migrationDb !== db) await migrationDb.destroy();
});
logger.info('database_ready', {
  engine: config.databaseUrl ? 'postgres' : 'pglite',
  migrationsApplied: applied,
});

// T052 C: argon2 동시성 제한 — 거절 로그는 1분에 한 번(공격 중 로그 폭주 방지)
const PASSWORD_HASH_BUSY_LOG_INTERVAL_MS = 60 * 1000;
let passwordHashRejected = 0;
let passwordHashBusyLoggedAt = Number.NEGATIVE_INFINITY;
const passwordHasher = createBoundedPasswordHasher({
  concurrency: config.passwordHash.concurrency,
  queueLimit: config.passwordHash.queueLimit,
  onRejected: (reason) => {
    passwordHashRejected += 1;
    const now = Date.now();
    if (now - passwordHashBusyLoggedAt < PASSWORD_HASH_BUSY_LOG_INTERVAL_MS) return;
    logger.warn('password_hash_busy', { reason, rejected: passwordHashRejected });
    passwordHashRejected = 0;
    passwordHashBusyLoggedAt = now;
  },
});

// T052 C: sessions_valid_after 캐시 — Redis가 있으면 Redis(svs:{userId}), 없으면 인스턴스 LRU. TTL ≤ 30초.
const sessionCutoffCache = config.redisUrl
  ? new RedisSessionCutoffCache(new RedisClient(config.redisUrl), config.sessionCutoffCacheTtlMs)
  : new LruSessionCutoffCache({ ttlMs: config.sessionCutoffCacheTtlMs });
const users = new CachedSessionCutoffUserStore(new SqlUserStore(db, passwordHasher), sessionCutoffCache, { logger });
logger.info('session_cutoff_cache_ready', { backend: config.redisUrl ? 'redis' : 'memory' });
const accessTokens = createAccessTokenService({
  secret: config.jwtSecret,
  previousSecret: config.jwtSecretPrevious,
  ttlMs: config.accessTtlMs,
});
const {
  store: refreshTokens,
  backend,
  needsExpirySweep,
} = createRefreshTokenStore({
  redisUrl: config.redisUrl,
  db,
  idleTtlMs: config.refreshIdleTtlMs,
  absoluteTtlMs: config.refreshAbsoluteTtlMs,
});
logger.info('refresh_token_store_ready', { backend });
if (needsExpirySweep) {
  await startRefreshTokenSweep({ store: refreshTokens, logger });
}

// T052 C: 30일 지난 tombstone 정리(부팅 1회 + 6시간마다, 배치 5,000행)
startTombstoneSweep({ pruner: new SqlTombstonePruner(db), logger });

const { limiters: rateLimiters, backend: rateLimitBackend } = createRateLimiters({ redisUrl: config.redisUrl, logger });
logger.info('rate_limiter_ready', { backend: rateLimitBackend });

// T052-A: 동기화 신호·세션 폐기 브로드캐스트(Redis 있으면 pub/sub 채널 `sync`, 없으면 인메모리)
const { broker: sync, backend: syncBackend } = await createSyncBroker({ redisUrl: config.redisUrl, logger });
logger.info('sync_broker_ready', { backend: syncBackend });

const app = createApp({
  config,
  users,
  userReader: new SqlUserReader(db),
  refreshTokens,
  accessTokens,
  tasks: new SqlTaskStore(db, config.quotas.tasksPerUser),
  taskSync: new SqlTaskSyncReader(db),
  projects: new SqlProjectStore(db, config.quotas.projectsPerUser),
  sync,
  revocations: sync,
  logger,
  rateLimiters,
});

export type { AppType } from '@bff/app';
export type { AppRouter } from '@bff/trpc/router';

export default {
  port: config.port,
  fetch: app.fetch,
};
