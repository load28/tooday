/**
 * T052-A 다중 인스턴스 통합 테스트 — 같은 Redis·같은 저장소(DB 역할)를 공유하는 BFF 인스턴스 2개.
 * Redis가 없으면 skip한다(CI test.yml은 redis 서비스를 띄워 skip 0으로 돈다).
 */
import { afterEach, describe, expect, it } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, SYNC_EVENTS_PATH, TRPC_ENDPOINT } from '@tooday/shared';
import { RedisClient } from 'bun';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
} from '#bff/modules/task/adapters/memory';
import type { BffConfig } from '#bff/platform/config';
import {
  DEFAULT_PASSWORD_HASH_LIMITS,
  DEFAULT_RATE_LIMITS,
  DEFAULT_SSE_MAX_CONNECTIONS_PER_USER,
  DEFAULT_SSE_MAX_LIFETIME_MS,
  DEFAULT_USER_QUOTAS,
} from '#bff/platform/config/limits';
import { MAX_SESSION_CUTOFF_CACHE_TTL_MS } from '#bff/platform/config/session';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';
import type { Logger } from '#bff/platform/logging';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { RedisSyncBroker } from '#bff/platform/redis-sync-broker';
import { RedisSseSlotStore } from '#bff/platform/sse-slots';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { SSE_LIMIT_RETRY_MS } from '#bff/sync-events';

const config: BffConfig = {
  port: 0,
  allowedOrigins: ['http://localhost:3000'],
  accessCookieName: 'tooday_access',
  refreshCookieName: 'tooday_refresh',
  cookieSecure: false,
  jwtSecret: 'test-only-not-a-secret-multi-instance',
  emailHashSecret: 'test-only-not-a-secret-email-hash',
  accessTtlMs: 60_000,
  refreshIdleTtlMs: 60_000,
  refreshAbsoluteTtlMs: 120_000,
  databaseUrl: '',
  pgPoolSize: 1,
  redisUrl: null,
  logFormat: 'json',
  logRequests: false,
  trustedProxyHops: 0,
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

const PASSWORD = 'tooday-multi-instance-pass';
const NEW_PASSWORD = 'tooday-multi-instance-next';
const NATIVE = { [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };
const TASK_INPUT = { title: '다중 인스턴스', projectId: null, date: '2026-07-04', startAt: '10:00', durationMin: 30 };
const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** DB 역할 — 두 인스턴스가 공유하는 저장소 */
const newDb = () => new InMemoryUserStore();

async function cluster() {
  const redis = await testRedis(); // 테스트 DB를 비운다
  const channel = `sync-test-${crypto.randomUUID()}`;
  const db = newDb();
  const sharedRefresh = new InMemoryRefreshTokenStore({
    idleTtlMs: config.refreshIdleTtlMs,
    absoluteTtlMs: config.refreshAbsoluteTtlMs,
  });
  const counter = new InMemorySyncCounter();
  const tasks = new InMemoryTaskStore(counter, config.quotas.tasksPerUser);
  const projects = new InMemoryProjectStore(counter, config.quotas.projectsPerUser);

  const instance = async () => {
    const broker = new RedisSyncBroker({
      publisher: new RedisClient(redisTestUrl ?? ''),
      subscriber: new RedisClient(redisTestUrl ?? ''),
      logger: silentLogger,
      channel,
    });
    await broker.start();
    cleanups.push(() => broker.close());
    const sseConnections = new ConnectionLimiter(config.sseMaxConnectionsPerUser);
    const limiter = new MemoryRateLimiter();
    const app = createApp({
      config,
      users: db,
      userReader: db,
      refreshTokens: sharedRefresh,
      accessTokens: createAccessTokenService({ secret: config.jwtSecret, ttlMs: config.accessTtlMs }),
      tasks,
      projects,
      taskSync: new InMemoryTaskSyncReader(tasks, projects),
      sync: broker,
      revocations: broker,
      logger: silentLogger,
      rateLimiters: { memory: limiter, open: limiter },
      sseConnections,
      sseSlots: new RedisSseSlotStore(redis),
    });
    return { app, broker, sseConnections };
  };
  return { a: await instance(), b: await instance(), db };
}

type TestApp = Awaited<ReturnType<typeof cluster>>['a']['app'];

function post(input: unknown, token?: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000',
      ...NATIVE,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: input === undefined ? undefined : JSON.stringify(input),
  };
}

async function signup(app: TestApp) {
  const res = await app.request(
    `${TRPC_ENDPOINT}/auth.signup`,
    post({ email: `multi-${crypto.randomUUID()}@tooday.app`, password: PASSWORD, name: '다중' }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: { data: { accessToken: string; user: { id: string } } } };
  return { token: body.result.data.accessToken, userId: body.result.data.user.id };
}

async function userIdOf(app: TestApp, token: string): Promise<string> {
  const body = (await (await me(app, token)).json()) as { result: { data: { user: { id: string } } } };
  return body.result.data.user.id;
}

const me = (app: TestApp, token: string) =>
  app.request(`${TRPC_ENDPOINT}/auth.getCurrentUser`, { headers: { Authorization: `Bearer ${token}` } });

/** SSE 본문에서 다음 이벤트 이름을 읽는다. 스트림이 끝나면 'closed', 시간 초과면 'timeout'. */
function sseReader(res: Response) {
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const nextEvent = async (timeoutMs = 2_000): Promise<string> => {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const end = buffer.indexOf('\n\n');
      if (end !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        return /^event: (\w+)$/m.exec(block)?.[1] ?? '';
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) return 'timeout';
      const chunk = await Promise.race([reader.read(), Bun.sleep(remaining).then(() => 'timeout' as const)]);
      if (chunk === 'timeout') return 'timeout';
      if (chunk.done) return 'closed';
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
  return { nextEvent, cancel: () => reader.cancel().catch(() => {}) };
}

describe.skipIf(!redisTestUrl)('다중 인스턴스 (T052 A, Redis)', () => {
  it('사용자당 SSE 상한은 두 인스턴스 합계로 센다 (T060)', async () => {
    const { a, b } = await cluster();
    const { token } = await signup(a.app);
    const open = (app: TestApp) => app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${token}` } });
    const streams: ReturnType<typeof sseReader>[] = [];
    for (let i = 0; i < config.sseMaxConnectionsPerUser; i += 1) {
      const res = await open(i % 2 === 0 ? a.app : b.app);
      expect(res.status).toBe(200);
      streams.push(sseReader(res));
    }
    // 각 인스턴스의 로컬 카운트는 상한 아래지만 합계가 찼다
    expect(a.sseConnections.count(await userIdOf(a.app, token))).toBeLessThan(config.sseMaxConnectionsPerUser);
    expect(await (await open(b.app)).text()).toBe(`retry: ${SSE_LIMIT_RETRY_MS}\n\n`);
    for (const stream of streams) await stream.cancel();
  });

  it('한쪽 인스턴스의 변경 신호가 다른 인스턴스의 SSE로 전달된다', async () => {
    const { a, b } = await cluster();
    const { token } = await signup(a.app);
    const res = await b.app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const stream = sseReader(res);
    expect(await stream.nextEvent()).toBe('change'); // 접속 직후 따라잡기 신호

    const created = await a.app.request(`${TRPC_ENDPOINT}/task.create`, post(TASK_INPUT, token));
    expect(created.status).toBe(200);
    expect(await stream.nextEvent()).toBe('change');
    await stream.cancel();
  });

  it('한쪽 logoutAll이 다른 인스턴스의 SSE를 즉시 끊는다(15분 수명을 기다리지 않음)', async () => {
    const { a, b } = await cluster();
    const { token, userId } = await signup(a.app);
    const res = await b.app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    const stream = sseReader(res);
    expect(await stream.nextEvent()).toBe('change');
    expect(b.sseConnections.count(userId)).toBe(1);

    const startedAt = Date.now();
    expect((await a.app.request(`${TRPC_ENDPOINT}/auth.logoutAll`, post(undefined, token))).status).toBe(200);
    expect(await stream.nextEvent(2_000)).toBe('closed');
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(b.sseConnections.count(userId)).toBe(0);
  });

  it('changePassword도 다른 인스턴스의 SSE를 끊는다', async () => {
    const { a, b } = await cluster();
    const { token, userId } = await signup(a.app);
    const res = await b.app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${token}` } });
    const stream = sseReader(res);
    expect(await stream.nextEvent()).toBe('change');

    const changed = await a.app.request(
      `${TRPC_ENDPOINT}/auth.changePassword`,
      post({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, token),
    );
    expect(changed.status).toBe(200);
    expect(await stream.nextEvent(2_000)).toBe('closed');
    expect(b.sseConnections.count(userId)).toBe(0);
  });

  it('계정 삭제 뒤 다른 인스턴스에서도 바로 401이고 SSE가 끊긴다', async () => {
    const { a, b } = await cluster();
    const { token } = await signup(a.app);
    expect((await me(b.app, token)).status).toBe(200);
    const res = await b.app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${token}` } });
    const stream = sseReader(res);
    expect(await stream.nextEvent()).toBe('change');

    const deleted = await a.app.request(`${TRPC_ENDPOINT}/auth.deleteAccount`, post({ password: PASSWORD }, token));
    expect(deleted.status).toBe(200);
    expect(await stream.nextEvent(2_000)).toBe('closed');
    expect((await me(b.app, token)).status).toBe(401);
  });
});

describe('Redis 없음 — 인메모리 브로커 (T052 A)', () => {
  function single() {
    const db = newDb();
    const broker = new InMemorySyncBroker();
    const sseConnections = new ConnectionLimiter(config.sseMaxConnectionsPerUser);
    const counter = new InMemorySyncCounter();
    const tasks = new InMemoryTaskStore(counter, config.quotas.tasksPerUser);
    const projects = new InMemoryProjectStore(counter, config.quotas.projectsPerUser);
    const limiter = new MemoryRateLimiter();
    const app = createApp({
      config,
      users: db,
      userReader: db,
      refreshTokens: new InMemoryRefreshTokenStore({
        idleTtlMs: config.refreshIdleTtlMs,
        absoluteTtlMs: config.refreshAbsoluteTtlMs,
      }),
      accessTokens: createAccessTokenService({ secret: config.jwtSecret, ttlMs: config.accessTtlMs }),
      tasks,
      projects,
      taskSync: new InMemoryTaskSyncReader(tasks, projects),
      sync: broker,
      revocations: broker,
      logger: silentLogger,
      rateLimiters: { memory: limiter, open: limiter },
      sseConnections,
    });
    return { app, sseConnections };
  }

  it('logoutAll은 이 인스턴스의 SSE를 끊는다(브로커 경유)', async () => {
    const { app, sseConnections } = single();
    const { token, userId } = await signup(app);
    const res = await app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${token}` } });
    const stream = sseReader(res);
    expect(await stream.nextEvent()).toBe('change');
    expect((await app.request(`${TRPC_ENDPOINT}/auth.logoutAll`, post(undefined, token))).status).toBe(200);
    expect(await stream.nextEvent(2_000)).toBe('closed');
    expect(sseConnections.count(userId)).toBe(0);
  });

  it('changePassword는 이 인스턴스의 SSE를 끊는다(브로커 경유)', async () => {
    const { app, sseConnections } = single();
    const { token, userId } = await signup(app);
    const res = await app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${token}` } });
    const stream = sseReader(res);
    expect(await stream.nextEvent()).toBe('change');
    const changed = await app.request(
      `${TRPC_ENDPOINT}/auth.changePassword`,
      post({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, token),
    );
    expect(changed.status).toBe(200);
    expect(await stream.nextEvent(2_000)).toBe('closed');
    expect(sseConnections.count(userId)).toBe(0);
  });

  it('deleteAccount는 이 인스턴스의 SSE를 끊는다(브로커 경유)', async () => {
    const { app, sseConnections } = single();
    const { token, userId } = await signup(app);
    const res = await app.request(SYNC_EVENTS_PATH, { headers: { Authorization: `Bearer ${token}` } });
    const stream = sseReader(res);
    expect(await stream.nextEvent()).toBe('change');
    expect((await app.request(`${TRPC_ENDPOINT}/auth.deleteAccount`, post({ password: PASSWORD }, token))).status).toBe(200);
    expect(await stream.nextEvent(2_000)).toBe('closed');
    expect(sseConnections.count(userId)).toBe(0);
  });
});
