import { it } from 'bun:test';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory'; import { RedisRefreshTokenStore } from '#bff/modules/auth/adapters/redis'; import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import type { RefreshTokenStore } from '#bff/modules/auth/ports'; import { testDatabase } from '#bff/platform/db/testing'; import { testRedis } from '#bff/platform/redis/testing';
const IDLE = 900, ABS = 3000, GRACE = 250, EDGE = 90;
function rng(a: number) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
it('세 저장소', async () => { const db = await testDatabase(), redis = await testRedis(); const o = { idleTtlMs: IDLE, absoluteTtlMs: ABS, reuseGraceMs: GRACE }; const users = new SqlUserStore(db);
  const c: Record<string, number> = { runs: 0, ops: 0, live: 0, ended: 0, renewed: 0, refused: 0, reuse: 0, edge: 0, bad: 0 }; const ex: string[] = [];
  const one = async (seed: number) => { const r = rng(seed); const user = await users.create({ email: `s${seed}@b.co`, password: 'pw', name: 'a', requestId: null });
    const stores: RefreshTokenStore[] = [new InMemoryRefreshTokenStore(o), new RedisRefreshTokenStore({ redis, ...o }), new SqlRefreshTokenStore({ db, ...o })];
    type S = { ids: string[]; born: number; toks: { t: string[]; exp: number; sup?: number }[] }; const ss: S[] = []; const same = (what: string, v: unknown[], w: string) => { if (new Set(v.map((x) => JSON.stringify(x))).size > 1) { c.bad!++; ex.push(`${seed}:${w} ${what} ${JSON.stringify(v)}`); } };
    const near = () => { const n = Date.now(); return ss.some((s) => Math.abs(n - s.born - ABS) < EDGE || s.toks.some((t) => Math.abs(n - t.exp) < EDGE || (t.sup !== undefined && Math.abs(n - t.sup - GRACE) < EDGE))); };
    for (let i = 0; i < 16; i++) { await Bun.sleep([0, 10, 60, 200, 400, 700, 1000][Math.floor(r() * 7)]!); if (near()) { c.edge!++; continue; } c.ops!++; const x = r(), now = Date.now();
      if (!ss.length || x < 0.15) { const g = await Promise.all(stores.map((s) => s.issue(user.id))); ss.push({ ids: g.map((y) => y.sessionId), born: now, toks: [{ t: g.map((y) => y.token), exp: now + IDLE }] }); }
      else { const s = ss[Math.floor(r() * ss.length)]!; const last = s.toks.at(-1)!; const t = r() < 0.7 ? last : s.toks[Math.floor(r() * s.toks.length)]!; const stale = now >= t.exp;
        if (x < 0.8) { if (stale && t !== last) continue; const key = r() < 0.6 ? 'k' : undefined; const re = [0, 0, 0]; const g = await Promise.all(stores.map((st, j) => st.rotate(t.t[j]!, { refreshKey: key, onReuseDetected: () => { re[j]!++; } })));
            if (r() < 0.4) { const again = await Promise.all(stores.map((st, j) => Promise.all([st.rotate(t.t[j]!, { refreshKey: key }), st.rotate(t.t[j]!, { refreshKey: key })]))); if (!near()) { same('함께 다시 갱신', again.map((y) => y.map(Boolean)), `${i}`); same('다시 준 것이 같은 토큰', again.map((y, j) => y.map((z) => z?.token === g[j]?.token)), `${i}`); c.again = (c.again ?? 0) + 1; } } same('갱신', g.map(Boolean), `${i}`); same('재사용', re, `${i}`); if (re[0]) c.reuse!++; if (g[0]) c.renewed!++; else c.refused!++; const f = g.map((y) => y?.token ?? ''); if (g.every(Boolean) && !s.toks.some((y) => y.t[1] === f[1])) { t.sup = now; s.toks.push({ t: f, exp: Math.min(now + IDLE, s.born + ABS) }); } }
        else if (x < 0.88) { if (stale) continue; await Promise.all(stores.map((st, j) => st.revoke(t.t[j]!))); }
        else if (x < 0.93) await Promise.all(stores.map((st) => st.revokeAllForUser(user.id)));
        else await Promise.all([stores[0]!.deleteExpired(1000), stores[2]!.deleteExpired(1000)]); }
      if (near()) continue; for (const s of ss) { const l = await Promise.all(stores.map((st, j) => st.isSessionLive(s.ids[j]!))); if (near()) break; same('살아 있음', l, `${i}`); c[l[0] ? 'live' : 'ended']!++; if (Date.now() >= s.toks.at(-1)!.exp && l.some(Boolean)) { c.bad!++; ex.push(`${seed}:${i} 끝난 세션이 산 것으로 보임`); } } }
    c.runs!++; };
  const until = performance.now() + 60_000; let seed = 1; await Promise.all(Array.from({ length: 40 }, async () => { while (performance.now() < until) await one(seed++); }));
  console.log(`## ${process.env.L} ${JSON.stringify(c)}`); for (const e of ex.slice(0, 5)) console.log(`## ${e}`);
}, 120_000);
