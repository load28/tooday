import { it } from 'bun:test'; import { sql } from 'kysely';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql'; import { testDatabase } from '#bff/platform/db/testing';
it('계획', async () => { const db = await testDatabase(); const user = await new SqlUserStore(db).create({ email: 'a@b.co', password: 'pw', name: 'a', requestId: null });
  const fill = (n: number, per: number, tag: string) => sql`insert into refresh_tokens (token_hash,user_id,session_id,expires_at,absolute_expires_at,superseded_at,session_created_at)
    select ${tag}::text || g::text, ${user.id}::uuid, md5(${tag}::text || (g / ${per}::int)::text)::uuid, now() + interval '14 days' * random(), now() + interval '60 days', case when g % ${per}::int = ${per - 1}::int then null else now() end, now() from generate_series(0, ${n - 1}::int) g`.execute(db);
  await fill(300_000, 100, 'x'); await fill(1344, 1344, 'y'); await fill(20_000, 20_000, 'z'); await fill(20_000, 1, 'w');
  const s = new SqlRefreshTokenStore({ db, idleTtlMs: 1, absoluteTtlMs: 1, reuseGraceMs: 0 });
  for (const stat of ['통계 없음', 'ANALYZE 뒤']) { if (stat !== '통계 없음') await sql`analyze refresh_tokens`.execute(db);
    const id = (x: string) => { const h = new Bun.CryptoHasher('md5').update(x).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
    for (const sid of ['x7', 'y0', 'z0', 'w9', 'none']) for (const [name, cond] of [['main', sql`absolute_expires_at > now()`], ['새 질의', sql`superseded_at is null and expires_at > now()`]] as const) {
      const { rows } = await sql<Record<string, string>>`explain (analyze, buffers) select token_hash from refresh_tokens where session_id = ${id(sid)} and ${cond}`.execute(db);
      console.log(`## [${stat}] ${sid} ${name}: ${rows.map((r) => r['QUERY PLAN']!.trim()).filter((l) => /Scan|Execution|Buffers|Removed/.test(l)).join(' | ')}`); }
    for (const sid of ['x7', 'y0', 'z0']) { const t: number[] = []; for (let i = 0; i < 100; i++) { const a = performance.now(); await s.isSessionLive(id(sid)); t.push(performance.now() - a); } console.log(`## [${stat}] ${sid} isSessionLive 가운데 ${t.sort((a, b) => a - b)[50]!.toFixed(2)}ms`); } }
}, 120_000);
