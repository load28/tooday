import { it } from 'bun:test';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { testDatabase } from '#bff/platform/db/testing';
import { testRedis } from '#bff/platform/redis/testing';
const out = (s: string) => console.log(`## ${s}`); const mid = (x: number[]) => x.sort((a, b) => a - b)[Math.floor(x.length / 2)]!.toFixed(2);
const mem = async (r: Awaited<ReturnType<typeof testRedis>>, p: string) => { let n = 0; const ks = await r.keys(p); for (const k of ks) n += Number(await r.send('MEMORY', ['USAGE', k, 'SAMPLES', '0'])); return `${ks.length}개 ${(n / 1024).toFixed(1)}KB`; };
it('날마다 로그인하고 로그아웃하지 않음: 하루 100ms, idle 14일, 절대 90일', async () => {
  const redis = await testRedis(); await redis.send('FLUSHDB', []); const s = new RedisRefreshTokenStore({ redis, idleTtlMs: 1400, absoluteTtlMs: 9000, reuseGraceMs: 0 });
  for (let d = 0; d < 120; d++) { const t = performance.now(); await s.issue('u'); await Bun.sleep(Math.max(0, 100 - (performance.now() - t))); }
  const list = await redis.scard('user-sessions:u'); const sessions = await mem(redis, 'session:*'); const tokens = await mem(redis, 'refresh:*');
  const t = performance.now(); await s.revokeAllForUser('u'); out(`120일 뒤 목록 ${list}, 세션 키 ${sessions}, 토큰 키 ${tokens}, 모두 로그아웃 ${(performance.now() - t).toFixed(1)}ms`);
}, 40_000);
it('한 세션을 오래 씀: 하루 32번 갱신(8시간), idle 14일, 90일 = 2,880번', async () => {
  const redis = await testRedis(); await redis.send('FLUSHDB', []); const s = new RedisRefreshTokenStore({ redis, idleTtlMs: 14 * 32 * 5, absoluteTtlMs: 60_000, reuseGraceMs: 0 });
  let t = await s.issue('u'); for (let i = 0; i < 2880; i++) { const a = performance.now(); t = (await s.rotate(t.token, { refreshKey: 'k' }))!; const left = 5 - (performance.now() - a); if (left > 0.5) await Bun.sleep(left); }
  const n = await redis.scard(`session:${t.sessionId}`); out(`갱신 2,880번 뒤 세션의 해시 ${n}, 세션 키 ${await mem(redis, 'session:*')}, 토큰 키 ${await mem(redis, 'refresh:*')}`);
  const at = performance.now(); await s.revoke(t.token); out(`로그아웃 ${(performance.now() - at).toFixed(2)}ms`);
}, 60_000);
it('갱신의 비용', async () => {
  const redis = await testRedis();
  for (const [live, ended] of [[0, 0], [448, 0], [1344, 0], [448, 2432], [1344, 7296]] as const) {
    await redis.send('FLUSHDB', []); const s = new RedisRefreshTokenStore({ redis, idleTtlMs: 600_000, absoluteTtlMs: 6_000_000, reuseGraceMs: 0 });
    let t = await s.issue('u'); for (let i = 0; i < live; i++) t = (await s.rotate(t.token, { refreshKey: 'k' }))!;
    for (let i = 0; i < ended; i += 500) await redis.sadd(`session:${t.sessionId}`, ...Array.from({ length: Math.min(500, ended - i) }, () => crypto.randomUUID().replaceAll('-', '').repeat(2)));
    const took: number[] = [], other: number[] = []; for (let i = 0; i < 200; i++) { const a = performance.now(); const p = s.rotate(t.token, { refreshKey: 'k' }); const q = redis.send('PING', []).then(() => performance.now() - a); t = (await p)!; took.push(performance.now() - a); other.push(await q); }
    const n = await redis.scard(`session:${t.sessionId}`); const a = performance.now(); await s.revoke(t.token);
    out(`산 토큰 ${live}, 끝난 토큰 ${ended}: 갱신 ${mid(took)}ms(다른 명령 ${mid(other)}ms), 200번 뒤 해시 ${n}, 로그아웃 ${(performance.now() - a).toFixed(2)}ms`);
  }
}, 60_000);
it('SQL의 세션 확인', async () => {
  const db = await testDatabase(); const user = await new SqlUserStore(db).create({ email: 'a@b.co', password: 'pw', name: 'a', requestId: null });
  const s = new SqlRefreshTokenStore({ db, idleTtlMs: 600_000, absoluteTtlMs: 6_000_000, reuseGraceMs: 0 });
  let t = await s.issue(user.id); let done = 0;
  for (const n of [0, 448, 1344]) { for (; done < n; done++) t = (await s.rotate(t.token, { refreshKey: 'k' }))!; await s.isSessionLive(t.sessionId); const took: number[] = []; for (let i = 0; i < 200; i++) { const a = performance.now(); await s.isSessionLive(t.sessionId); took.push(performance.now() - a); } out(`SQL 바뀐 토큰 ${n}: 세션 확인 ${mid(took)}ms`); }
}, 60_000);
