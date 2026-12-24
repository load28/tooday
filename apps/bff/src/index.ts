import { sql } from 'kysely';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { createBoundedPasswordHasher } from '#bff/modules/auth/password';
import { createRefreshTokenStore } from '#bff/modules/auth/refresh-token-store';
import { startRefreshTokenSweep } from '#bff/modules/auth/refresh-token-sweeper';
import { CachedSessionCutoffUserStore, createSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import { startTombstoneSweep } from '#bff/modules/task/tombstone-sweeper';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { loadConfig, productionConfigWarnings } from '#bff/platform/config';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';
import { startAuditRetention } from '#bff/platform/db/audit-retention';
import { lockedJobRunner } from '#bff/platform/db/job-lock';
import { migrateToLatest, pendingMigrations } from '#bff/platform/db/migrate';
import {
  createPostgresDatabase,
  createPostgresMigrationDatabase,
  createPostgresReadinessDatabase,
} from '#bff/platform/db/postgres';
import { startProcessLogger } from '#bff/platform/process-start';
import { createRateLimiters } from '#bff/platform/rate-limit/create';
import { createReadiness, DEFAULT_READINESS_TIMEOUT_MS } from '#bff/platform/readiness';
import { createRedisConnections } from '#bff/platform/redis/client';
import { assertRedisCredentials } from '#bff/platform/redis/credentials';
import { createSyncBroker } from '#bff/platform/redis-sync-broker';
import { loadRuntimeConfig } from '#bff/platform/runtime-config';
import { createShutdown } from '#bff/platform/shutdown';
import { RedisSseSlotStore } from '#bff/platform/sse-slots';

const logger = startProcessLogger();
const config = loadConfig();
const runtime = loadRuntimeConfig();
for (const warning of productionConfigWarnings(config)) {
  logger.warn('config_warning', { code: warning.code, detail: warning.message });
}

const db = createPostgresDatabase({
  url: config.databaseUrl,
  poolSize: config.pgPoolSize,
  timeouts: config.pgTimeouts,
  logger,
});
// T057: 개발은 부팅 때 적용한다. 프로덕션은 배포 전 Job(`bun run migrate`)이 적용하고, 여기서는 스키마가
// 코드보다 뒤처졌는지만 확인한다. 롤링 배포 중 DB가 더 앞선 것(옛 Pod 재시작)은 허용한다.
// 마이그레이션은 statement_timeout 없는 별도 연결로 돌린다(요청 풀 타임아웃 10초에 DDL이 끊기지 않게).
let applied: string[] = [];
if (runtime.migrateOnBoot) {
  const migrationDb = createPostgresMigrationDatabase({ url: config.databaseUrl, timeouts: config.pgTimeouts, logger });
  ({ applied } = await migrateToLatest(migrationDb, { logger }).finally(() => migrationDb.destroy()));
} else {
  const pending = await pendingMigrations(db);
  if (pending.length > 0) {
    logger.error('database_schema_behind', { pending });
    throw new Error(`적용되지 않은 마이그레이션이 있다(${pending.join(', ')}). 배포 전 마이그레이션 Job을 먼저 돌린다.`);
  }
}
logger.info('database_ready', { migrateOnBoot: runtime.migrateOnBoot, migrationsApplied: applied });

// T052 C: argon2 동시성 제한 — 거절 경고는 해시기가 1분에 한 번 남긴다(공격 중 로그 폭주 방지)
const passwordHasher = createBoundedPasswordHasher({
  concurrency: config.passwordHash.concurrency,
  queueLimit: config.passwordHash.queueLimit,
  logger,
});

await assertRedisCredentials(config.redisUrl, { logger });

// T179: 연 쪽이 닫는다 — 저장소·리미터가 쓰는 Redis 명령 연결은 여기서 열고 종료 때 닫는다. REDIS_URL이 없으면 null.
const redisConnections = createRedisConnections(config.redisUrl, { logger });

// T052 C: sessions_valid_after 캐시 — Redis가 있으면 Redis(svs:{userId}), 없으면 인스턴스 LRU. TTL ≤ 30초.
const sessionCutoffCache = createSessionCutoffCache({
  redis: redisConnections.open('session-cutoff'),
  ttlMs: config.sessionCutoffCacheTtlMs,
});
const users = new CachedSessionCutoffUserStore(new SqlUserStore(db, passwordHasher), sessionCutoffCache, { logger });
logger.info('session_cutoff_cache_ready', { backend: sessionCutoffCache.backend });
const accessTokens = createAccessTokenService({
  secret: config.jwtSecret,
  previousSecret: config.jwtSecretPrevious,
  ttlMs: config.accessTtlMs,
});
const {
  store: refreshTokens,
  backend,
  expiredTokenCleanerOn,
} = createRefreshTokenStore({
  redis: redisConnections.open('refresh-tokens'),
  db,
  idleTtlMs: config.refreshIdleTtlMs,
  absoluteTtlMs: config.refreshAbsoluteTtlMs,
  reuseGraceMs: config.refreshReuseGraceMs,
});
logger.info('refresh_token_store_ready', { backend });
// T059: 주기 정리는 DB advisory lock으로 여러 Pod 중 한 곳에서만 돈다.
const stopRefreshTokenSweep = expiredTokenCleanerOn
  ? startRefreshTokenSweep({ logger, runJob: lockedJobRunner(db, expiredTokenCleanerOn) }).stop
  : () => {};

// T052 C: 30일 지난 tombstone 정리(부팅 1회 + 6시간마다, 배치 5,000행)
const stopTombstoneSweep = startTombstoneSweep({
  logger,
  runJob: lockedJobRunner(db, (conn) => new SqlTombstonePruner(conn)),
}).stop;
const stopAuditRetention = startAuditRetention({ logger, runJob: lockedJobRunner(db, (conn) => conn) }).stop;

const { limiters: rateLimiters, backend: rateLimitBackend } = createRateLimiters({
  redis: redisConnections.open('rate-limit'),
  logger,
  expectedReplicas: runtime.expectedReplicas,
});
logger.info('rate_limiter_ready', { backend: rateLimitBackend });

// T052-A: 동기화 신호·세션 폐기 브로드캐스트(Redis 있으면 pub/sub 채널 `sync`, 없으면 인메모리)
const {
  broker: sync,
  backend: syncBackend,
  close: closeSyncBroker,
} = await createSyncBroker({ redisUrl: config.redisUrl, logger });
logger.info('sync_broker_ready', { backend: syncBackend });

// T056: 종료 때 이 인스턴스의 SSE를 모두 닫으려고 레지스트리를 여기서 만든다.
const sseConnections = new ConnectionLimiter(config.sseMaxConnectionsPerUser);
// T060: Redis가 있으면 사용자당 SSE 상한을 모든 Pod 합계로 센다.
const sseSlotRedis = redisConnections.open('sse-slots');
const sseSlots = sseSlotRedis && new RedisSseSlotStore(sseSlotRedis);
const readinessDb = createPostgresReadinessDatabase({
  url: config.databaseUrl,
  answerWithinMs: DEFAULT_READINESS_TIMEOUT_MS,
  logger,
});
const readiness = createReadiness(
  [
    {
      name: 'database',
      required: true,
      run: async () => {
        await sql`select 1`.execute(readinessDb);
      },
    },
  ],
  { logger },
);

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
  sseConnections,
  sseSlots,
  readiness,
});

const server = Bun.serve({
  port: config.port,
  fetch: app.fetch,
  idleTimeout: runtime.idleTimeoutSeconds,
});
logger.info('server_started', { port: server.port, idleTimeoutSeconds: runtime.idleTimeoutSeconds });

const shutdown = createShutdown({
  logger,
  readiness,
  server,
  sseConnections,
  stopJobs: [stopTombstoneSweep, stopRefreshTokenSweep, stopAuditRetention],
  closeConnections: [closeSyncBroker, () => db.destroy(), () => readinessDb.destroy()],
  closeRedis: () => redisConnections.closeAll(),
  drainDelayMs: runtime.shutdownDrainDelayMs,
  sseCloseSpreadMs: runtime.shutdownSseSpreadMs,
  timeoutMs: runtime.shutdownTimeoutMs,
  sleep: Bun.sleep,
  exit: (code) => process.exit(code),
});
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
