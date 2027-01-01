import { type AppDeps, createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { InMemoryWebTicketStore } from '#bff/modules/auth/adapters/memory/web-tickets';
import {
  InMemoryProjectStore,
  InMemoryTaskDatabase,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
  InMemoryTombstonePruner,
} from '#bff/modules/task/adapters/memory';
import type { TombstonePruner } from '#bff/modules/task/ports';
import type { BffConfig } from '#bff/platform/config';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { createReadiness } from '#bff/platform/readiness';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { silentLogger } from '#bff/platform/testing';

type StoreDeps = 'users' | 'userReader' | 'refreshTokens' | 'tasks' | 'projects' | 'taskSync';

type TestAppDeps = Pick<AppDeps, 'config' | StoreDeps> & Partial<AppDeps>;

export function signalledRetryMs(body: string): number | null {
  const [, retry] = /^event: change\ndata: \nretry: (\d+)\n\n$/.exec(body) ?? [];
  return retry === undefined ? null : Number(retry);
}

export function memoryStores(config: BffConfig, users = new InMemoryUserStore()) {
  const taskDatabase = new InMemoryTaskDatabase();
  return {
    users,
    // InMemoryUserStore가 포트 밖 findById로 UserReader를 구조적으로 충족한다 — 같은 가짜 users 테이블
    userReader: users,
    refreshTokens: new InMemoryRefreshTokenStore({
      idleTtlMs: config.refreshIdleTtlMs,
      absoluteTtlMs: config.refreshAbsoluteTtlMs,
      reuseGraceMs: config.refreshReuseGraceMs,
    }),
    tasks: new InMemoryTaskStore(taskDatabase, config.quotas),
    projects: new InMemoryProjectStore(taskDatabase, config.quotas),
    taskSync: new InMemoryTaskSyncReader(taskDatabase),
    tombstonePruner: new InMemoryTombstonePruner(taskDatabase),
  } satisfies Pick<AppDeps, StoreDeps> & { tombstonePruner: TombstonePruner };
}

export function testApp(deps: TestAppDeps) {
  const { config } = deps;
  const limiter = new MemoryRateLimiter();
  return createApp({
    accessTokens: createAccessTokenService(config),
    sync: new InMemorySyncBroker({ logger: silentLogger }),
    rateLimiters: { memory: limiter, open: limiter },
    logger: silentLogger,
    sseConnections: new ConnectionLimiter(config),
    revocations: new InMemorySyncBroker({ logger: silentLogger }),
    takeovers: new InMemorySyncBroker({ logger: silentLogger }),
    sseSlots: null,
    readiness: createReadiness([], { logger: silentLogger }),
    webTickets: new InMemoryWebTicketStore(),
    ...deps,
  });
}
