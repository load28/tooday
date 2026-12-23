/**
 * T052 C 자원 고갈 방어 통합 테스트 — 실제 Hono 앱(createApp)에 요청을 보내 검증한다.
 * argon2 동시성 제한(503 SERVER_BUSY + Retry-After: 1), 오래된 커서의 SYNC_CURSOR_EXPIRED(412).
 */
import { describe, expect, it } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import type { PasswordHasher } from '#bff/modules/auth/password';
import { createBoundedPasswordHasher } from '#bff/modules/auth/password';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
  InMemoryTombstonePruner,
} from '#bff/modules/task/adapters/memory';
import { pruneTombstonesOnce, TOMBSTONE_RETENTION_MS } from '#bff/modules/task/tombstone-sweeper';
import type { BffConfig } from '#bff/platform/config';
import {
  DEFAULT_PASSWORD_HASH_LIMITS,
  DEFAULT_RATE_LIMITS,
  DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
  DEFAULT_SSE_MAX_LIFETIME_MS,
  DEFAULT_USER_QUOTAS,
} from '#bff/platform/config/limits';
import { MAX_SESSION_CUTOFF_CACHE_TTL_MS } from '#bff/platform/config/session';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { silentLogger } from '#bff/platform/testing';

const PASSWORD = 'correct-horse-battery';

/** 느린 가짜 해시 — release()를 부를 때까지 끝나지 않고, 동시에 돈 최대 개수를 기록한다 */
function gatedHasher() {
  let running = 0;
  let maxRunning = 0;
  const gates: Array<() => void> = [];
  const gated = async <T>(value: T): Promise<T> => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    await new Promise<void>((resolve) => gates.push(resolve));
    running -= 1;
    return value;
  };
  const hasher: PasswordHasher = {
    hash: (password) => gated(`fake:${password}`),
    verify: (password, hash) => gated(hash === `fake:${password}`),
  };
  return {
    hasher,
    get maxRunning() {
      return maxRunning;
    },
    get waiting() {
      return gates.length;
    },
    releaseAll() {
      for (const release of gates.splice(0)) release();
    },
  };
}

function setup(users = new InMemoryUserStore()) {
  const config: BffConfig = {
    port: 0,
    allowedOrigins: ['http://localhost:3000'],
    accessCookieName: 'tooday_access',
    refreshCookieName: 'tooday_refresh',
    cookieSecure: false,
    jwtSecret: 'test-only-not-a-secret-jwt',
    emailHashSecret: 'test-only-not-a-secret-email-hash',
    accessTtlMs: 60_000,
    refreshIdleTtlMs: 60_000,
    refreshAbsoluteTtlMs: 120_000,
    databaseUrl: '',
    pgPoolSize: 1,
    redisUrl: null,
    logFormat: 'json',
    logRequests: false,
    trustedProxyHops: 1,
    rateLimits: DEFAULT_RATE_LIMITS,
    sseMaxConnectionsPerUser: DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
    sseMaxLifetimeMs: DEFAULT_SSE_MAX_LIFETIME_MS,
    isProduction: false,
    bodyLimitBytes: 100 * 1024,
    pgTimeouts: {
      statementTimeoutMs: 10_000,
      idleInTransactionTimeoutMs: 10_000,
      connectTimeoutMs: 5_000,
      queryResponseTimeoutMs: 30_000,
    },
    quotas: DEFAULT_USER_QUOTAS,
    passwordHash: DEFAULT_PASSWORD_HASH_LIMITS,
    sessionCutoffCacheTtlMs: MAX_SESSION_CUTOFF_CACHE_TTL_MS,
  };
  const counter = new InMemorySyncCounter();
  const tasks = new InMemoryTaskStore(counter, config.quotas.tasksPerUser);
  const projects = new InMemoryProjectStore(counter, config.quotas.projectsPerUser);
  const limiter = new MemoryRateLimiter();
  const app = createApp({
    config,
    users,
    userReader: users,
    refreshTokens: new InMemoryRefreshTokenStore({
      idleTtlMs: config.refreshIdleTtlMs,
      absoluteTtlMs: config.refreshAbsoluteTtlMs,
    }),
    accessTokens: createAccessTokenService({ secret: config.jwtSecret, ttlMs: config.accessTtlMs }),
    tasks,
    projects,
    taskSync: new InMemoryTaskSyncReader(tasks, projects),
    sync: new InMemorySyncBroker(),
    logger: silentLogger,
    rateLimiters: { memory: limiter, open: limiter },
  });
  return { app, tasks, projects };
}

type TestApp = ReturnType<typeof setup>['app'];
const path = (procedure: string) => `${TRPC_ENDPOINT}/${procedure}`;

function post(input: unknown, ip: string, headers: Record<string, string> = {}): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', 'X-Forwarded-For': ip, ...headers },
    body: JSON.stringify(input),
  };
}

function signup(app: TestApp, n: number) {
  return app.request(
    path('auth.signup'),
    post({ email: `user${n}@tooday.app`, password: PASSWORD, name: '테스터' }, `10.0.0.${n}`, {
      [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND,
    }),
  );
}

/** 대기열이 원하는 상태가 될 때까지 이벤트 루프를 돌린다 */
async function until(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !predicate(); i += 1) await Bun.sleep(1);
  expect(predicate()).toBe(true);
}

describe('argon2 동시성 제한 (T052 C)', () => {
  it('동시 실행은 상한을 넘지 않고, 대기열이 차면 즉시 503 SERVER_BUSY + Retry-After: 1', async () => {
    const gate = gatedHasher();
    const hasher = createBoundedPasswordHasher({ concurrency: 2, queueLimit: 2, inner: gate.hasher, logger: silentLogger });
    const { app } = setup(new InMemoryUserStore(hasher));

    // 2개 실행 + 2개 대기까지 받는다
    const accepted = [1, 2, 3, 4].map((n) => signup(app, n));
    await until(() => gate.waiting === 2);
    // 대기열(2)이 찼으니 다음 요청들은 해시에 닿지 않고 바로 503
    const rejected = await Promise.all([signup(app, 5), signup(app, 6)]);
    for (const res of rejected) {
      expect(res.status).toBe(503);
      expect(res.headers.get('retry-after')).toBe('1');
      expect(await res.json()).toMatchObject({ error: { data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 } } });
    }

    // 실행 중인 것이 끝나면 대기열이 차례로 빠진다
    await until(() => gate.waiting === 2);
    gate.releaseAll();
    await until(() => gate.waiting === 2);
    gate.releaseAll();
    const results = await Promise.all(accepted);
    expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(gate.maxRunning).toBe(2);
  });

  it('대기가 상한(maxWaitMs)을 넘기면 503', async () => {
    const gate = gatedHasher();
    const hasher = createBoundedPasswordHasher({
      concurrency: 1,
      queueLimit: 8,
      maxWaitMs: 30,
      inner: gate.hasher,
      logger: silentLogger,
    });
    const { app } = setup(new InMemoryUserStore(hasher));

    const first = signup(app, 1);
    await until(() => gate.waiting === 1);
    const waited = await signup(app, 2);
    expect(waited.status).toBe(503);
    expect(waited.headers.get('retry-after')).toBe('1');

    gate.releaseAll();
    expect((await first).status).toBe(200);
  });

  it('로그인의 더미 검증(없는 이메일)도 같은 제한을 받는다 — 포화 시 401이 아니라 503', async () => {
    const gate = gatedHasher();
    const hasher = createBoundedPasswordHasher({ concurrency: 1, queueLimit: 1, inner: gate.hasher, logger: silentLogger });
    const { app } = setup(new InMemoryUserStore(hasher));
    const login = (ip: string) => app.request(path('auth.login'), post({ email: 'nobody@tooday.app', password: PASSWORD }, ip));

    const running = login('10.1.0.1');
    const queued = login('10.1.0.2');
    await until(() => gate.waiting === 1);
    const overflow = await login('10.1.0.3');
    expect(overflow.status).toBe(503);

    gate.releaseAll();
    await until(() => gate.waiting === 1);
    gate.releaseAll();
    expect((await running).status).toBe(401);
    expect((await queued).status).toBe(401);
  });
});

describe('tombstone 정리와 만료 커서 (T052 C)', () => {
  async function seed() {
    const ctx = setup();
    const res = await signup(ctx.app, 1);
    const { accessToken } = ((await res.json()) as { result: { data: { accessToken: string } } }).result.data;
    const headers = { Authorization: `Bearer ${accessToken}` };
    const create = async (title: string) => {
      const created = await ctx.app.request(
        path('task.create'),
        post({ title, projectId: null, date: '2026-11-29', startAt: '09:00', durationMin: 30 }, '10.0.0.1', headers),
      );
      expect(created.status).toBe(200);
      return ((await created.json()) as { result: { data: { task: { id: string } } } }).result.data.task.id;
    };
    const changes = (cursor: number) =>
      ctx.app.request(`${path('task.changes')}?input=${encodeURIComponent(JSON.stringify({ cursor }))}`, { headers });
    return { ...ctx, headers, create, changes };
  }

  it('정리된 tombstone보다 이른 커서는 412 PRECONDITION_FAILED, 0과 최신 커서는 200', async () => {
    const { app, tasks, projects, headers, create, changes } = await seed();
    const doomed = await create('지울 일'); // seq 1
    await create('남을 일'); // seq 2
    const removed = await app.request(path('task.delete'), post({ id: doomed }, '10.0.0.1', headers)); // seq 3
    expect(removed.status).toBe(200);

    // 31일 전에 지운 것으로 옮기고 정리
    tasks.backdateDeletion(doomed, Date.now() - TOMBSTONE_RETENTION_MS - 24 * 60 * 60 * 1000);
    const pruned = await pruneTombstonesOnce({ pruner: new InMemoryTombstonePruner(tasks, projects) });
    expect(pruned).toEqual({ deleted: { tasks: 1, projects: 0 }, finished: true });

    for (const cursor of [1, 2]) {
      const res = await changes(cursor);
      expect(res.status).toBe(412);
      expect(await res.json()).toMatchObject({ error: { data: { code: 'PRECONDITION_FAILED', httpStatus: 412 } } });
    }
    expect((await changes(0)).status).toBe(200);
    expect((await changes(3)).status).toBe(200);
  });

  it('30일이 안 된 tombstone은 정리하지 않는다', async () => {
    const { app, tasks, projects, headers, create, changes } = await seed();
    const doomed = await create('지울 일');
    await app.request(path('task.delete'), post({ id: doomed }, '10.0.0.1', headers));
    tasks.backdateDeletion(doomed, Date.now() - TOMBSTONE_RETENTION_MS + 60_000);

    expect(await pruneTombstonesOnce({ pruner: new InMemoryTombstonePruner(tasks, projects) })).toEqual({
      deleted: { tasks: 0, projects: 0 },
      finished: true,
    });
    expect((await changes(1)).status).toBe(200);
  });
});
