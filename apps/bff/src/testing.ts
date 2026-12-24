import { type AppDeps, createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
} from '#bff/modules/task/adapters/memory';
import type { BffConfig } from '#bff/platform/config';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { createReadiness } from '#bff/platform/readiness';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { silentLogger } from '#bff/platform/testing';

type StoreDeps = 'users' | 'userReader' | 'refreshTokens' | 'tasks' | 'projects' | 'taskSync';

type TestAppDeps = Pick<AppDeps, 'config' | StoreDeps> & Partial<AppDeps>;

export function memoryStores(config: BffConfig, users = new InMemoryUserStore()) {
  const counter = new InMemorySyncCounter();
  const tasks = new InMemoryTaskStore(counter, config.quotas.tasksPerUser);
  const projects = new InMemoryProjectStore(counter, config.quotas.projectsPerUser);
  return {
    users,
    // InMemoryUserStore가 포트 밖 findById로 UserReader를 구조적으로 충족한다 — 같은 가짜 users 테이블
    userReader: users,
    refreshTokens: new InMemoryRefreshTokenStore({
      idleTtlMs: config.refreshIdleTtlMs,
      absoluteTtlMs: config.refreshAbsoluteTtlMs,
      reuseGraceMs: config.refreshReuseGraceMs,
    }),
    tasks,
    projects,
    taskSync: new InMemoryTaskSyncReader(tasks, projects),
  } satisfies Pick<AppDeps, StoreDeps>;
}

export function testApp(deps: TestAppDeps) {
  const { config } = deps;
  const limiter = new MemoryRateLimiter();
  return createApp({
    accessTokens: createAccessTokenService({
      secret: config.jwtSecret,
      previousSecret: config.jwtSecretPrevious,
      ttlMs: config.accessTtlMs,
    }),
    sync: new InMemorySyncBroker({ logger: silentLogger }),
    rateLimiters: { memory: limiter, open: limiter },
    logger: silentLogger,
    sseConnections: new ConnectionLimiter(config.sseMaxConnectionsPerUser),
    revocations: new InMemorySyncBroker({ logger: silentLogger }),
    sseSlots: null,
    readiness: createReadiness([]),
    ...deps,
  });
}
