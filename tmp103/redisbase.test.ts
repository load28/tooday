import { afterAll, expect, it } from 'bun:test';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { testRedis } from '#bff/platform/redis/testing';
const U = '00000000-0000-0000-0000-000000000001';
const T = { idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 };
const out = (s: string) => console.log(`## [redis] ${s}`);
it('쌓임', async () => {
  const redis = await testRedis();
  const s = new RedisRefreshTokenStore({ redis, ...T });
  for (const n of [10, 300, 1000, 3000]) {
    await redis.send('FLUSHDB', []);
    const t = await s.issue(U);
    for (let i = 0; i < n; i++) await s.revoke((await s.issue(U)).token);
    const size = await redis.scard(`user-sessions:${U}`);
    const mem = await redis.send('MEMORY', ['USAGE', `user-sessions:${U}`, 'SAMPLES', '0']);
    const t0 = performance.now(); await s.revokeAllForUser(U); const all = performance.now() - t0;
    out(`로그인과 로그아웃 ${n}번 뒤 산 세션 1, 목록 ${size}, ${mem}바이트, 모두 로그아웃 ${all.toFixed(1)}ms`);
    expect(await s.isSessionLive(t.sessionId)).toBe(false);
  }
}, 100_000);
it('끊김', async () => {
  const redis = await testRedis();
  for (let cut = 1; cut <= 7; cut++) {
    await redis.send('FLUSHDB', []);
    let n = 0;
    const count = (f: (...a: never[]) => unknown) => (...a: unknown[]) => { n += 1; if (n > cut) throw new Error('끊김'); return (f as (...a: unknown[]) => unknown)(...a); };
    const p = new Proxy(redis, { get: (o, k) => { const v = Reflect.get(o, k); return typeof v === 'function' ? count(v.bind(o) as never) : v; } });
    const r = await new RedisRefreshTokenStore({ redis: p as never, ...T }).issue(U).then(() => '성공', (e) => String(e.message));
    const keys = (await redis.keys('*')).sort();
    const ttl = await Promise.all(keys.map(async (k) => `${k.split(':')[0]} ${await redis.pttl(k)}`));
    out(`명령 ${cut}개 뒤 끊김: ${r}, 남은 키 ${ttl.join(', ')}`);
  }
}, 30_000);
