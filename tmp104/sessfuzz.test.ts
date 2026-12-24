import { it } from 'bun:test';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis';
import { testRedis } from '#bff/platform/redis/testing';
const IDLE = 600, ABS = 2400, GRACE = 200, EDGE = 60;
type Tok = { r: string; m: string; at: number; exp: number; sup?: number };
function rng(a: number) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
it('무작위: Redis와 모형', async () => {
  const redis = await testRedis(); await redis.send('FLUSHDB', []); const o = { idleTtlMs: IDLE, absoluteTtlMs: ABS, reuseGraceMs: GRACE };
  const c = { runs: 0, old: 0, oldBad: 0, ops: 0, edge: 0, rotate: 0, find: 0, reuse: 0, live: 0, idleLive: 0, set: 0, ttl: 0, list: 0, revokeLeft: 0, resumed: 0 }; const ex: string[] = [];
  async function one(seed: number) {
    const r = rng(seed); const u = `u${seed}`; const real = new RedisRefreshTokenStore({ redis, ...o }), model = new InMemoryRefreshTokenStore(o);
    const sessions: { id: string; born: number; toks: Tok[]; dead?: boolean }[] = [];
    const login = async () => { const now = Date.now(); const [a, b] = [await real.issue(u), await model.issue(u)]; sessions.push({ id: a.sessionId, born: now, toks: [{ r: a.token, m: b.token, at: now, exp: now + IDLE }] }); };
    await login();
    for (let i = 0; i < 14; i++) {
      await Bun.sleep([0, 5, 40, 150, 230, 300, 450, 700][Math.floor(r() * 8)]!); c.ops++;
      const s = sessions[Math.floor(r() * sessions.length)]!; const last = s.toks.at(-1)!; const x = r();
      if (x < 0.15) { await login(); continue; }
      const t = x < 0.7 ? last : s.toks[Math.floor(r() * s.toks.length)]!; const key = r() < 0.7 ? 'k' : `other${i}`;
      const now = Date.now(); const near = (v: number) => Math.abs(now - v) < EDGE;
      if (s.toks.some((y) => near(y.exp) || (y.sup !== undefined && near(y.sup + GRACE))) || near(s.born + ABS)) { c.edge++; continue; }
      if (x > 0.93) { if (now >= t.exp) continue; await real.revoke(t.r); await model.revoke(t.m); { s.dead = true; if (await redis.exists(`session:${s.id}`)) { c.revokeLeft++; ex.push(`${seed} 폐기 뒤 세션이 남음`); } } continue; }
      if (now >= t.exp && t !== last) { const live = await redis.exists(`session:${s.id}`); let n = 0; const got = await real.rotate(t.r, { refreshKey: key, onReuseDetected: () => { n++; } }); c.old++; if (got || n || live !== await redis.exists(`session:${s.id}`)) { c.oldBad++; ex.push(`${seed}:${i} 끝난 옛 토큰이 무언가 바꿈`); } continue; }
      if (Boolean(await real.findRenewableUserId(t.r, key)) !== Boolean(await model.findRenewableUserId(t.m, key)) && now < t.exp) { c.find++; ex.push(`${seed}:${i} find`); }
      let ra = 0, rb = 0; const a = await real.rotate(t.r, { refreshKey: key, onReuseDetected: () => { ra++; } }), b = await model.rotate(t.m, { refreshKey: key, onReuseDetected: () => { rb++; } });
      const gone = now >= t.exp;
      if (Boolean(a) !== Boolean(b)) { c.rotate++; ex.push(`${seed}:${i} rotate ${Boolean(a)} ${Boolean(b)} gone ${gone}`); }
      if (ra !== rb && !gone) { c.reuse++; ex.push(`${seed}:${i} reuse ${ra} ${rb}`); } if (ra) s.dead = true; if (a) c.resumed++;
      if (a && b && !s.toks.some((y) => y.r === a.token)) { t.sup = now; s.toks.push({ r: a.token, m: b.token, at: now, exp: Math.min(now + IDLE, s.born + ABS) }); }
      for (const y of sessions) {
        const e = y.toks.at(-1)!.exp; if (Math.abs(Date.now() - e) < EDGE) continue; const want = !y.dead && Date.now() < e; const got = await real.isSessionLive(y.id);
        if (got !== want) { if (got) c.idleLive++; else { c.live++; ex.push(`${seed}:${i} live ${got} ${want}`); } }
        if (want) { const hashes = await redis.smembers(`session:${y.id}`); if (y.toks.length > hashes.length + y.toks.filter((z) => z.exp <= Date.now() + EDGE).length) { c.set++; ex.push(`${seed}:${i} 산 해시가 빠짐`); } const p = await redis.pttl(`session:${y.id}`); if (Math.abs(p - (e - Date.now())) > EDGE) c.ttl++; if (!(await redis.sismember(`user-sessions:${u}`, y.id))) { c.list++; ex.push(`${seed}:${i} 목록에 없음`); } }
      }
    }
    c.runs++;
  }
  const until = performance.now() + 40_000; let seed = Number(process.env.FROM ?? 0); await Promise.all(Array.from({ length: 150 }, async () => { while (performance.now() < until) await one(seed++); }));
  console.log(`## ${JSON.stringify(c)}`); for (const e of ex.slice(0, 8)) console.log(`## ${e}`);
}, 80_000);
