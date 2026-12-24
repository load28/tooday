import { it } from 'bun:test'; import { sql } from 'kysely';
import { SqlRefreshTokenStore as New, SqlUserStore } from '#bff/modules/auth/adapters/sql'; import { SqlRefreshTokenStore as Old } from '#bff/modules/auth/adapters/sql-main';
import { testDatabase } from '#bff/platform/db/testing';
const o = { idleTtlMs: 900, absoluteTtlMs: 2600, reuseGraceMs: 120 };
function rng(a: number) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
it('Pod 둘', async () => { const db = await testDatabase(); const users = new SqlUserStore(db); const reader = new New({ db, ...o });
  const c: Record<string, number> = { runs: 0, ops: 0, rotated: 0, repeated: 0, refused: 0, revoked: 0, reuse: 0, sampled: 0, checked: 0, live: 0, ended: 0, '산 세션을 끝났다고 함': 0, '폐기한 세션이 삶': 0, '끝난 세션을 살았다고 함': 0, '안 바뀐 행이 둘 이상': 0 }; const ex: string[] = []; const bad = (k: string, w: string) => { c[k]!++; ex.push(`${k} ${w}`); };
  const one = async (seed: number) => { const r = rng(seed); const user = await users.create({ email: `p${seed}@b.co`, password: 'pw', name: 'a', requestId: null }); const pods = [new Old({ db, ...o }) as unknown as New, new New({ db, ...o })];
    const toks: { t: string; s: string; exp: number; key?: string }[] = []; const gone = new Set<string>(); const dying = new Set<string>(), born = new Set<string>(); let swept = false; const falses: string[] = []; const last = new Map<string, number>();
    const add = (x: { token: string; sessionId: string; expiresAt: number } | null) => { if (!x) { c.refused!++; return; } if (toks.some((y) => y.t === x.token)) { c.repeated!++; return; } toks.push({ t: x.token, s: x.sessionId, exp: x.expiresAt }); if (!last.has(x.sessionId)) born.add(x.sessionId); last.set(x.sessionId, Math.max(last.get(x.sessionId) ?? 0, x.expiresAt)); c.rotated!++; };
    const op = async () => { c.ops!++; const p = pods[Math.floor(r() * 2)]!, x = r(); const t = toks[r() < 0.7 ? toks.length - 1 : Math.floor(r() * toks.length)];
      if (x < 0.2 || !t) return add(await p.issue(user.id));
      if (x < 0.85) { let hit: string | null = null; const g = await p.rotate(t.t, { refreshKey: r() < 0.6 ? 'k' : undefined, onReuseDetected: (q) => { hit = q.sessionId; } }); if (hit) { c.reuse!++; gone.add(hit); } return add(g); }
      if (x < 0.92) { const sure = t.exp - Date.now() > 100; await p.revoke(t.t); (sure ? gone : dying).add(t.s); c.revoked!++; return; }
      if (x < 0.95) { swept = true; const before = [...last.keys()]; await p.revokeAllForUser(user.id); for (const s of before) gone.add(s); return; }
      await p.deleteExpired(500); };
    await op();
    for (let i = 0; i < 10; i++) { let busy = true; born.clear(); swept = false; falses.length = 0; const watch = (async () => { while (busy) { const ids = [...last.keys()].filter((s) => !dying.has(s) && !gone.has(s)); const s = ids[Math.floor(Math.random() * ids.length)]; if (!s) { await Bun.sleep(1); continue; } const before = last.get(s)!; const ok = await reader.isSessionLive(s); if (Date.now() < before - 60) { c.sampled!++; if (!ok) falses.push(s); } } })();
      await Promise.all(Array.from({ length: 1 + Math.floor(r() * 4) }, op)); busy = false; await watch; if (swept) for (const s of born) dying.add(s); for (const s of falses) if (!gone.has(s) && !dying.has(s)) bad('산 세션을 끝났다고 함', `${seed}:${i} 도는 중`); else c.killed = (c.killed ?? 0) + 1; await Bun.sleep([0, 0, 20, 130, 400, 950][Math.floor(r() * 6)]!);
      const { rows } = await sql<{ session_id: string; n: number }>`select session_id, count(*)::int as n from refresh_tokens where user_id = ${user.id} and superseded_at is null group by session_id`.execute(db); const open = new Map(rows.map((x) => [x.session_id, x.n])); if (rows.some((x) => x.n > 1)) bad('안 바뀐 행이 둘 이상', `${seed}:${i}`);
      for (const [s, e] of last) { if (Math.abs(Date.now() - e) < 60) continue; const want = !gone.has(s) && Date.now() < e; const got = await reader.isSessionLive(s); if (Math.abs(Date.now() - e) < 60) continue; c.checked!++; c[got ? 'live' : 'ended']!++; if (got && gone.has(s)) bad('폐기한 세션이 삶', `${seed}:${i}`); else if (got && !want) bad('끝난 세션을 살았다고 함', `${seed}:${i}`); else if (!got && want && !dying.has(s)) bad('산 세션을 끝났다고 함', `${seed}:${i} 행 ${open.get(s)}`); } }
    c.runs!++; };
  const until = performance.now() + 60_000; let seed = 1; await Promise.all(Array.from({ length: 16 }, async () => { while (performance.now() < until) await one(seed++); }));
  console.log(`## ${JSON.stringify(c)}`); for (const e of ex.slice(0, 6)) console.log(`## ${e}`);
}, 120_000);
