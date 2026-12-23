import { expect, it } from 'bun:test';
import * as v from 'valibot';
import { RedisRefreshTokenStore as NewRedis } from '#bff/modules/auth/adapters/redis';
import { SqlRefreshTokenStore as NewSql, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { testDatabase } from '#bff/platform/db/testing';
import { testRedis } from '#bff/platform/redis/testing';
const OLD = process.env.OLD_ROOT;
const { RedisRefreshTokenStore: OldRedis } = await import(`${OLD}/apps/bff/src/modules/auth/adapters/redis.ts`);
const { SqlRefreshTokenStore: OldSql } = await import(`${OLD}/apps/bff/src/modules/auth/adapters/sql.ts`);
const { refreshRequestSchema: oldRequest } = await import(`${OLD}/packages/shared/src/auth.ts`);
const { refreshRequestSchema: newRequest } = await import('@tooday/shared');
const K = 'k'.repeat(43), O = 'o'.repeat(43);
const TTL = { idleTtlMs: 60_000, absoluteTtlMs: 120_000 };
const kinds: Array<[string, (grace: number) => Promise<any>]> = [
  ['redis', async (reuseGraceMs) => { const redis = await testRedis(); const o = { redis, ...TTL, reuseGraceMs }; return { old: new OldRedis(o), now: new NewRedis(o), userId: 'u1' }; }],
  ['sql', async (reuseGraceMs) => { const db = await testDatabase(); const u = await new SqlUserStore(db).create({ email: 'c@tooday.app', password: 'password123', name: 'c', requestId: 'r' }); const o = { db, ...TTL, reuseGraceMs }; return { old: new OldSql(o), now: new NewSql(o), userId: u.id }; }],
];
for (const [name, make] of kinds) {
  it(`${name}: 옛 버전이 만든 토큰을 새 버전이 키로 바꾸고 다시 준다`, async () => {
    const { old, now, userId } = await make(0);
    const t0 = await old.issue(userId);
    const t1 = await now.rotate(t0.token, { refreshKey: K });
    expect((await now.rotate(t0.token, { refreshKey: K })).token).toBe(t1.token);
    expect((await old.rotate(t1.token)).sessionId).toBe(t0.sessionId);
  });
  it(`${name}: 새 버전이 바꾼 토큰의 재시도가 옛 버전에 닿으면 유예 안은 거절만, 지나면 재사용`, async () => {
    const g = await make(60_000);
    const a0 = await g.now.issue(g.userId);
    const a1 = await g.now.rotate(a0.token, { refreshKey: K });
    expect(await g.old.rotate(a0.token)).toBeNull();
    expect(await g.old.isSessionLive(a0.sessionId)).toBe(true);
    expect((await g.now.rotate(a0.token, { refreshKey: K })).token).toBe(a1.token);
    const { old, now, userId } = await make(0);
    const reused: unknown[] = [];
    const t0 = await now.issue(userId);
    await now.rotate(t0.token, { refreshKey: K });
    expect(await old.rotate(t0.token, { onReuseDetected: (s: unknown) => reused.push(s) })).toBeNull();
    expect(reused).toHaveLength(1);
    expect(await now.isSessionLive(t0.sessionId)).toBe(false);
  });
  it(`${name}: 새 토큰을 옛 버전이 쓴 뒤에는 새 버전도 다시 주지 않는다`, async () => {
    const { old, now, userId } = await make(0);
    const reused: unknown[] = [];
    const t0 = await now.issue(userId);
    const t1 = await now.rotate(t0.token, { refreshKey: K });
    await old.rotate(t1.token);
    expect(await now.rotate(t0.token, { refreshKey: K, onReuseDetected: (s: unknown) => reused.push(s) })).toBeNull();
    expect(reused).toHaveLength(1);
  });
  it(`${name}: 옛 버전이 바꾼 토큰은 키가 있어도 재사용이다`, async () => {
    const { old, now, userId } = await make(0);
    const t0 = await old.issue(userId);
    await old.rotate(t0.token);
    expect(await now.rotate(t0.token, { refreshKey: O })).toBeNull();
    expect(await now.isSessionLive(t0.sessionId)).toBe(false);
  });
}
it('요청 본문: 옛 BFF는 갱신 키를 버리고, 새 BFF는 키 없는 요청을 받는다', () => {
  expect(v.parse(oldRequest, { refreshKey: K })).toEqual({});
  expect(v.parse(newRequest, {})).toEqual({});
});
