import { describe, it } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { CachedSessionCutoffUserStore, RedisSessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
} from '#bff/modules/task/adapters/memory';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { loadConfig } from '#bff/platform/config';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';
import { pgTestUrl, storedAuditEvents, testDatabase } from '#bff/platform/db/testing';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';

const TTL = { idleTtlMs: 60_000, absoluteTtlMs: 120_000 };
const logger = { info: () => {}, warn: () => {}, error: () => {} };

async function revoke(arg: string, redisUrl: string) {
  const child = Bun.spawn(['bun', 'src/revoke-user-sessions.ts', arg], {
    cwd: `${import.meta.dir}/..`,
    env: { ...process.env, NODE_ENV: 'test', BFF_LOG_FORMAT: 'json', DATABASE_URL: pgTestUrl, REDIS_URL: redisUrl },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  return { code, logs: `${out}${err}`.split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((l) => [l.message, l.userId]) };
}

const native = { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };

describe('T250 measure', () => {
  for (const backend of ['redis', 'postgres'] as const) {
    for (const spelling of ['lower', 'UPPER'] as const) {
      it(`${backend} ${spelling}`, async () => {
        const db = await testDatabase();
        const redis = await testRedis();
        const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: pgTestUrl } as never);
        const users = new CachedSessionCutoffUserStore(new SqlUserStore(db), new RedisSessionCutoffCache(redis, 30_000));
        const refreshTokens =
          backend === 'redis' ? new RedisRefreshTokenStore({ redis, ...TTL }) : new SqlRefreshTokenStore({ db, ...TTL });
        const counter = new InMemorySyncCounter();
        const tasks = new InMemoryTaskStore(counter, 100);
        const projects = new InMemoryProjectStore(counter, 100);
        const broker = new InMemorySyncBroker();
        const limiter = new MemoryRateLimiter();
        const app = createApp({
          config,
          users,
          userReader: new SqlUserReader(db),
          refreshTokens,
          accessTokens: createAccessTokenService({ secret: config.jwtSecret, ttlMs: 60_000 }),
          tasks,
          projects,
          taskSync: new InMemoryTaskSyncReader(tasks, projects),
          sync: broker,
          revocations: broker,
          logger,
          rateLimiters: { memory: limiter, open: limiter },
          sseConnections: new ConnectionLimiter(10),
        });
        const post = (path: string, input: unknown) =>
          app.request(`${TRPC_ENDPOINT}/${path}`, { method: 'POST', headers: native, body: JSON.stringify(input) });
        const me = async (token: string) =>
          (await app.request(`${TRPC_ENDPOINT}/auth.getCurrentUser`, { headers: { Authorization: `Bearer ${token}` } })).status;
        const signup = (await (await post('auth.signup', { email: 'a@test.dev', password: 'correct-horse-battery', name: 'n' })).json()) as any;
        const { accessToken, refreshToken, user } = signup.result.data;
        const row: Record<string, unknown> = { backend, spelling, meBefore: await me(accessToken) };
        await Bun.sleep(1_100);
        const result = await revoke(spelling === 'UPPER' ? user.id.toUpperCase() : user.id, backend === 'redis' ? (redisTestUrl ?? '') : '');
        Object.assign(row, result, { loggedStoredId: result.logs.at(-1)?.[1] === user.id });
        row.audit = (await storedAuditEvents(db)).map((e) => [e.event, e.userId === user.id]);
        row.keys = ((await redis.send('KEYS', ['*'])) as string[]).map((k) => k.replace(user.id, '<id>').replace(user.id.toUpperCase(), '<ID>')).filter((k) => /id>/i.test(k));
        row.meOldToken = await me(accessToken);
        const refreshed = await post('auth.refresh', { refreshToken });
        row.refresh = refreshed.status;
        const next = refreshed.status === 200 ? ((await refreshed.json()) as any).result.data : null;
        await redis.send('DEL', [`svs:${user.id}`]);
        row.afterCacheExpiry = { oldToken: await me(accessToken), newToken: next && (await me(next.accessToken)) };
        if (next) row.secondRefresh = (await post('auth.refresh', { refreshToken: next.refreshToken })).status;
        console.log(`T250 ${JSON.stringify(row)}`);
      }, 30_000);
    }
  }
});
