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
import { lockedJobRunner } from '#bff/platform/db/job-lock';
import { migrateToLatest, pendingMigrations } from '#bff/platform/db/migrate';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import { createLogger } from '#bff/platform/logging';
import { createRateLimiters } from '#bff/platform/rate-limit/create';
import { createReadiness } from '#bff/platform/readiness';
import { createRedisConnections } from '#bff/platform/redis/client';
import { createSyncBroker } from '#bff/platform/redis-sync-broker';
import { loadRuntimeConfig } from '#bff/platform/runtime-config';
import { RedisSseSlotStore } from '#bff/platform/sse-slots';

const config = loadConfig();
const runtime = loadRuntimeConfig();
const logger = createLogger(config.logFormat);
for (const warning of productionConfigWarnings()) {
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
  ({ applied } = await migrateToLatest(migrationDb).finally(() => migrationDb.destroy()));
} else {
  const pending = await pendingMigrations(db);
  if (pending.length > 0) {
    logger.error('database_schema_behind', { pending });
    throw new Error(`적용되지 않은 마이그레이션이 있다(${pending.join(', ')}). 배포 전 마이그레이션 Job을 먼저 돌린다.`);
  }
}
logger.info('database_ready', { migrateOnBoot: runtime.migrateOnBoot, migrationsApplied: applied });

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

// T179: 연 쪽이 닫는다 — 저장소·리미터가 쓰는 Redis 명령 연결은 여기서 열고 종료 때 닫는다. REDIS_URL이 없으면 null.
const redisConnections = createRedisConnections(config.redisUrl);

// T052 C: sessions_valid_after 캐시 — Redis가 있으면 Redis(svs:{userId}), 없으면 인스턴스 LRU. TTL ≤ 30초.
const sessionCutoffCache = createSessionCutoffCache({
  redis: redisConnections.open(),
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
  needsExpirySweep,
} = createRefreshTokenStore({
  redis: redisConnections.open(),
  db,
  idleTtlMs: config.refreshIdleTtlMs,
  absoluteTtlMs: config.refreshAbsoluteTtlMs,
  reuseGraceMs: config.refreshReuseGraceMs,
});
logger.info('refresh_token_store_ready', { backend });
// T059: 주기 정리는 DB advisory lock으로 여러 Pod 중 한 곳에서만 돈다.
const runJob = lockedJobRunner(db);
const stopRefreshTokenSweep = needsExpirySweep ? startRefreshTokenSweep({ store: refreshTokens, logger, runJob }).stop : () => {};

// T052 C: 30일 지난 tombstone 정리(부팅 1회 + 6시간마다, 배치 5,000행)
const stopTombstoneSweep = startTombstoneSweep({ pruner: new SqlTombstonePruner(db), logger, runJob }).stop;

const { limiters: rateLimiters, backend: rateLimitBackend } = createRateLimiters({
  redis: redisConnections.open(),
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
const sseSlotRedis = redisConnections.open();
const sseSlots = sseSlotRedis ? new RedisSseSlotStore(sseSlotRedis) : undefined;
const readiness = createReadiness([
  {
    name: 'database',
    required: true,
    run: async () => {
      await sql`select 1`.execute(db);
    },
  },
]);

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

/**
 * T056: 정상 종료. 쿠버네티스는 Pod를 내릴 때 SIGTERM을 보내고 terminationGracePeriodSeconds 뒤 SIGKILL한다.
 * 1) /ready를 503으로 바꾸고 drain 지연만큼 기다린다 — 로드밸런서·엔드포인트 목록에서 빠질 시간이다.
 * 2) 새 연결을 멈추고 SSE를 닫는다. 클라이언트는 다시 붙으며 다른 Pod로 간다(커서가 놓친 변경을 메운다).
 * 3) 처리 중인 요청을 shutdownTimeoutMs까지 기다린 뒤 주기 작업·브로커·Redis 연결·DB 풀을 닫는다.
 */
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('shutdown_started', { signal, drainDelayMs: runtime.shutdownDrainDelayMs });
  readiness.markDraining();
  if (runtime.shutdownDrainDelayMs > 0) await Bun.sleep(runtime.shutdownDrainDelayMs);
  const stopped = server.stop(false);
  const sseClosed = sseConnections.closeAll();
  const timedOut = await Promise.race([stopped.then(() => false), Bun.sleep(runtime.shutdownTimeoutMs).then(() => true)]);
  if (timedOut) await server.stop(true);
  stopTombstoneSweep();
  stopRefreshTokenSweep();
  await Promise.allSettled([closeSyncBroker(), db.destroy()]);
  redisConnections.closeAll();
  logger.info('shutdown_completed', { signal, sseClosed, forced: timedOut });
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
