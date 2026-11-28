import { createApp } from '@bff/app';
import { createAccessTokenService } from '@bff/modules/auth/access-token';
import { SqlUserStore } from '@bff/modules/auth/adapters/sql';
import { createRefreshTokenStore } from '@bff/modules/auth/refresh-token-store';
import { startRefreshTokenSweep } from '@bff/modules/auth/refresh-token-sweeper';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader } from '@bff/modules/task/adapters/sql';
import { SqlUserReader } from '@bff/modules/user/adapters/sql';
import { loadConfig, productionConfigWarnings } from '@bff/platform/config';
import { migrateToLatest } from '@bff/platform/db/migrate';
import { createPgliteDatabase } from '@bff/platform/db/pglite';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '@bff/platform/db/postgres';
import { createLogger } from '@bff/platform/logging';
import { createRateLimiters } from '@bff/platform/rate-limit/create';
import { InMemorySyncBroker } from '@bff/platform/sync-broker';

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

const users = new SqlUserStore(db);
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

const { limiters: rateLimiters, backend: rateLimitBackend } = createRateLimiters({ redisUrl: config.redisUrl, logger });
logger.info('rate_limiter_ready', { backend: rateLimitBackend });

const app = createApp({
  config,
  users,
  userReader: new SqlUserReader(db),
  refreshTokens,
  accessTokens,
  tasks: new SqlTaskStore(db, config.quotas.tasksPerUser),
  taskSync: new SqlTaskSyncReader(db),
  projects: new SqlProjectStore(db, config.quotas.projectsPerUser),
  sync: new InMemorySyncBroker(),
  logger,
  rateLimiters,
});

export type { AppType } from '@bff/app';
export type { AppRouter } from '@bff/trpc/router';

export default {
  port: config.port,
  fetch: app.fetch,
};
