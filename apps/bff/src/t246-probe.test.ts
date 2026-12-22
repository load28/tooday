import { expect, it } from 'bun:test';
import { TRPC_ENDPOINT } from '@tooday/shared';
import { sql } from 'kysely';
import { createApp } from '#bff/app';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { SqlUserReader } from '#bff/modules/user/adapters/sql';
import { loadConfig } from '#bff/platform/config';
import { testDatabase } from '#bff/platform/db/testing';
import { MemoryRateLimiter } from '#bff/platform/rate-limit/memory';
import { testRedis } from '#bff/platform/redis/testing';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';

const PASSWORD = 'tooday-probe-one';
const calls = [
  { path: 'auth.changePassword', input: { currentPassword: PASSWORD, newPassword: 'tooday-probe-two' } },
  { path: 'auth.logoutAll', input: undefined },
  { path: 'auth.deleteAccount', input: { password: PASSWORD } },
];
for (const { path, input } of calls) {
  it(path, async () => {
    const db = await testDatabase();
    const redis = await testRedis();
    let down = false;
    const flaky = new Proxy(redis, {
      get(target, key) {
        const value = Reflect.get(target, key);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (down && key === 'smembers') return Promise.reject(new Error('redis down'));
          return value.apply(target, args);
        };
      },
    });
    const config = loadConfig({ NODE_ENV: 'test' });
    const events: string[] = [];
    const log = (message: string) => void events.push(message);
    const limiter = new MemoryRateLimiter();
    const app = createApp({
      config,
      users: new SqlUserStore(db),
      userReader: new SqlUserReader(db),
      refreshTokens: new RedisRefreshTokenStore({ redis: flaky, idleTtlMs: 60_000, absoluteTtlMs: 120_000 }),
      accessTokens: createAccessTokenService({ secret: config.jwtSecret, ttlMs: config.accessTtlMs }),
      tasks: new SqlTaskStore(db),
      projects: new SqlProjectStore(db),
      taskSync: new SqlTaskSyncReader(db),
      sync: new InMemorySyncBroker(),
      rateLimiters: { memory: limiter, open: limiter },
      logger: { info: log, warn: log, error: log },
    });
    const post = (procedure: string, body: unknown, headers: Record<string, string> = {}) =>
      app.request(`${TRPC_ENDPOINT}/${procedure}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', 'X-Client': 'native', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const signup = await post('auth.signup', { email: 'probe@tooday.app', password: PASSWORD, name: 'p' });
    const token = ((await signup.json()) as { result: { data: { accessToken: string } } }).result.data.accessToken;
    const row = () => sql<Record<string, unknown>>`select md5(password_hash) as pw, sessions_valid_after as cut from users`.execute(db);
    const before = (await row()).rows[0];
    events.length = 0;
    down = true;
    const res = await post(path, input, { Authorization: `Bearer ${token}`, 'X-Request-Id': 'probe-0001-abcdef' });
    const after = (await row()).rows[0];
    const table = await sql<{ t: string | null }>`select to_regclass('audit_events')::text as t`.execute(db);
    const audit = table.rows[0]?.t
      ? (await sql<{ event: string; request_id: string }>`select event, request_id from audit_events order by occurred_at`.execute(db)).rows
      : '표 없음';
    console.log(
      'PROBE',
      JSON.stringify({
        path,
        status: res.status,
        passwordChanged: before?.pw !== after?.pw,
        cutoffSet: before?.cut === null && after?.cut !== null,
        log: events,
        audit,
      }),
    );
    expect(res.status).toBe(500);
  });
}
