import { afterEach, describe, expect, it, setSystemTime } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { CachedSessionCutoffUserStore, RedisSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
} from '#bff/modules/task/adapters/memory';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { loadConfig } from '#bff/platform/config';
import { testDatabase, withFailingUserUpdate } from '#bff/platform/db/testing';
import type { Logger } from '#bff/platform/logging';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';

const config = loadConfig({ NODE_ENV: 'test' });
const EMAIL = 'change-password@tooday.app';
const PASSWORD = 'tooday-change-password-old';
const NEW_PASSWORD = 'tooday-change-password-new';

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

async function cluster() {
  const db = await testDatabase();
  const redis = await testRedis();
  const broker = new InMemorySyncBroker();
  const counter = new InMemorySyncCounter();
  const tasks = new InMemoryTaskStore(counter, config.quotas.tasksPerUser);
  const projects = new InMemoryProjectStore(counter, config.quotas.projectsPerUser);

  const instance = () => {
    const messages: string[] = [];
    const record = (message: string) => void messages.push(message);
    const logger: Logger = { info: record, warn: record, error: record };
    const cutoffCache = new RedisSessionCutoffCache(redis, config.sessionCutoffCacheTtlMs);
    const refreshTokens = new RedisRefreshTokenStore({
      redis,
      idleTtlMs: config.refreshIdleTtlMs,
      absoluteTtlMs: config.refreshAbsoluteTtlMs,
    });
    const limiter = new MemoryRateLimiter();
    const app = createApp({
      config,
      users: new CachedSessionCutoffUserStore(new SqlUserStore(db), cutoffCache, { logger, writeRetryDelaysMs: [] }),
      userReader: new SqlUserReader(db),
      refreshTokens,
      accessTokens: createAccessTokenService({ secret: config.jwtSecret, ttlMs: config.accessTtlMs }),
      tasks,
      projects,
      taskSync: new InMemoryTaskSyncReader(tasks, projects),
      sync: broker,
      revocations: broker,
      logger,
      rateLimiters: { memory: limiter, open: limiter },
    });
    const post = async (procedure: string, input: unknown, accessToken?: string) =>
      app.request(`${TRPC_ENDPOINT}/${procedure}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:3000',
          [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND,
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify(input),
      });
    return {
      messages,
      cutoffCache,
      refreshTokens,
      login: (password: string) => post('auth.login', { email: EMAIL, password }),
      changePassword: ({ accessToken }: Tokens) =>
        post('auth.changePassword', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, accessToken),
      accessStatus: async ({ accessToken }: Tokens) => {
        const headers = { Authorization: `Bearer ${accessToken}` };
        return (await app.request(`${TRPC_ENDPOINT}/auth.getCurrentUser`, { headers })).status;
      },
      refreshStatus: async ({ refreshToken }: Tokens) => (await post('auth.refresh', { refreshToken })).status,
    };
  };

  await new SqlUserStore(db).create({ email: EMAIL, password: PASSWORD, name: '변경' });
  return { db, a: instance(), b: instance() };
}

type Instance = Awaited<ReturnType<typeof cluster>>['a'];

async function loggedIn(instance: Instance): Promise<Tokens> {
  const res = await instance.login(PASSWORD);
  expect(res.status).toBe(200);
  const { result } = (await res.json()) as { result: { data: Tokens } };
  return result.data;
}

async function twoDevices({ a, b }: { a: Instance; b: Instance }) {
  const devices = { mine: await loggedIn(a), other: await loggedIn(b) };
  expect(await accessStatuses([a, b], Object.values(devices))).toEqual([200, 200, 200, 200]);
  return devices;
}

async function twoDevicesFiveSecondsAgo(instances: { a: Instance; b: Instance }) {
  setSystemTime(new Date(Date.now() - 5_000));
  try {
    return await twoDevices(instances);
  } finally {
    setSystemTime();
  }
}

const accessStatuses = (instances: Instance[], devices: Tokens[]) =>
  Promise.all(instances.flatMap((instance) => devices.map((device) => instance.accessStatus(device))));

const loginStatuses = async (instance: Instance) => ({
  oldPassword: (await instance.login(PASSWORD)).status,
  newPassword: (await instance.login(NEW_PASSWORD)).status,
});

describe.skipIf(!redisTestUrl)('비밀번호 변경이 중간에 실패할 때 남는 상태 (PostgreSQL·Redis, 인스턴스 2개)', () => {
  afterEach(() => {
    setSystemTime();
  });

  for (const column of ['password_hash', 'sessions_valid_after'] as const) {
    it(`PostgreSQL이 ${column} 쓰기에서 실패하면 500이고, 옛 비밀번호와 옛 세션이 그대로다`, async () => {
      const { db, a, b } = await cluster();
      const { mine, other } = await twoDevicesFiveSecondsAgo({ a, b });

      const res = await withFailingUserUpdate(db, column, () => a.changePassword(mine));

      expect(res.status).toBe(500);
      expect(await loginStatuses(b)).toEqual({ oldPassword: 200, newPassword: 401 });
      expect(await accessStatuses([a, b], [mine, other])).toEqual([200, 200, 200, 200]);
      expect(await b.refreshStatus(other)).toBe(200);
      expect(a.messages).not.toContain('auth_password_changed');
    });
  }

  it('PostgreSQL에 쓴 뒤 세션 폐기가 실패하면 500이고, 새 비밀번호만 통하며 옛 세션은 무효화 시각으로 거부된다', async () => {
    const { a, b } = await cluster();
    const { mine, other } = await twoDevicesFiveSecondsAgo({ a, b });
    a.refreshTokens.revokeAllForUser = () => Promise.reject(new Error('redis down'));

    expect((await a.changePassword(mine)).status).toBe(500);

    expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 200 });
    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
    expect([await a.refreshStatus(mine), await b.refreshStatus(other)]).toEqual([401, 401]);
    expect(a.messages).not.toContain('auth_password_changed');
  });

  it('PostgreSQL에 쓴 뒤 캐시 쓰기가 실패해도 200이고, 옛 세션은 폐기되어 거부된다', async () => {
    const { a, b } = await cluster();
    const { mine, other } = await twoDevicesFiveSecondsAgo({ a, b });
    a.cutoffCache.set = () => Promise.reject(new Error('redis down'));

    expect((await a.changePassword(mine)).status).toBe(200);

    expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 200 });
    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
    expect(a.messages).toContain('session_cutoff_cache_write_failed');
    expect(a.messages).toContain('auth_password_changed');
  });

  it('새 세션 발급이 실패하면 500이고, 새 비밀번호만 통하며 옛 세션은 모두 끝나 있다', async () => {
    const { a, b } = await cluster();
    const { mine, other } = await twoDevicesFiveSecondsAgo({ a, b });
    a.refreshTokens.issue = () => Promise.reject(new Error('redis down'));

    expect((await a.changePassword(mine)).status).toBe(500);

    expect(await loginStatuses(b)).toEqual({ oldPassword: 401, newPassword: 200 });
    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
  });

  it('모두 성공하면 변경과 같은 초에 만든 옛 세션도 끝나고, 같은 초에 발급한 새 세션은 두 인스턴스에서 통한다', async () => {
    const { a, b } = await cluster();
    setSystemTime(new Date());
    const { mine, other } = await twoDevices({ a, b });

    const res = await a.changePassword(mine);

    expect(res.status).toBe(200);
    const { result } = (await res.json()) as { result: { data: { tokens: Tokens } } };
    expect(await accessStatuses([a, b], [mine, other])).toEqual([401, 401, 401, 401]);
    expect(await accessStatuses([a, b], [result.data.tokens])).toEqual([200, 200]);
    expect(await b.refreshStatus(result.data.tokens)).toBe(200);
    expect(a.messages).toContain('auth_password_changed');
  });
});
