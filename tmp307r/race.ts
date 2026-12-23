import { testConfig } from '#bff/platform/config/testing';
import { InMemoryRefreshTokenStore, InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { createRedisClient } from '#bff/platform/redis/client';
import { silentLogger } from '#bff/platform/testing';
import { retryIdempotent } from '#bff/platform/retry-idempotent';
const ttl = { idleTtlMs: 600_000, absoluteTtlMs: 1_200_000, reuseGraceMs: 20_000 };
const db = createPostgresDatabase({ url: process.env.PG_TEST_URL as string, poolSize: 5, timeouts: testConfig().pgTimeouts, logger: silentLogger });
const redis = createRedisClient(process.env.REDIS_TEST_URL as string, { name: 'race', logger: silentLogger });
const input = () => ({ email: `r${crypto.randomUUID()}@tooday.app`, password: 'tooday-pass-123', name: 'r' });
const makes = {
  메모리: async () => ({ s: new InMemoryRefreshTokenStore(ttl), userId: (await new InMemoryUserStore().create(input())).id }),
  SQL: async () => ({ s: new SqlRefreshTokenStore({ db, ...ttl }), userId: (await new SqlUserStore(db).create(input())).id }),
  Redis: async () => ({ s: new RedisRefreshTokenStore({ redis, ...ttl }), userId: crypto.randomUUID() }),
};
const key = 'q'.repeat(43);
for (const [name, make] of Object.entries(makes)) {
  const tally = new Map<string, number>();
  for (let i = 0; i < 300; i += 1) {
    const { s, userId } = await make();
    const old = await s.issue(userId);
    const other = await s.issue(userId);
    let left = 1 + (i % 3);
    const after = i % 2 === 0;
    const wait = Math.random() * 6;
    const logout = retryIdempotent(async () => { if (left > 0) { left -= 1; if (after) await s.revoke(old.token); throw new Error('lost'); } await s.revoke(old.token); }, { everyMs: 2, withinMs: 500 }).then(() => 200, () => 500);
    const refresh = Bun.sleep(wait).then(() => s.rotate(old.token, i % 5 === 0 ? {} : { refreshKey: key }));
    const [out, next] = await Promise.all([logout, refresh]);
    const again = next ? await s.rotate(next.token) : null;
    const k = `로그아웃${out} 갱신${next ? '됨' : '거절'} 세션${await s.isSessionLive(old.sessionId) ? '살아있음' : '끝남'} 새토큰${again ? '쓰임' : '안쓰임'} 다른세션${await s.isSessionLive(other.sessionId) ? '남음' : '끝남'}`;
    tally.set(k, (tally.get(k) ?? 0) + 1);
  }
  console.log(`## [경합] ${name} ${JSON.stringify(Object.fromEntries(tally))}`);
}
process.exit(0);
