import { it } from 'bun:test';
import { sql } from 'kysely';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { testDatabase } from '#bff/platform/db/testing';
it('갱신과 겹친 세션 확인', async () => {
  const db = await testDatabase(); const user = await new SqlUserStore(db).create({ email: 'x@tooday.app', password: 'pw', name: 'x', requestId: null });
  const o = { idleTtlMs: 60_000, absoluteTtlMs: 600_000, reuseGraceMs: 20_000 }; const a = new SqlRefreshTokenStore({ db, ...o }), b = new SqlRefreshTokenStore({ db, ...o });
  const until = performance.now() + 35_000; let checks = 0, dead = 0, rotations = 0, revoked = 0, back = 0, many = 0, looks = 0, most = 0, noneLive = 0;
  const look = (async () => { while (performance.now() < until) { const { rows } = await sql<{ n: number }>`select max(n)::int as n from (select count(*) filter (where superseded_at is null) as n from refresh_tokens group by session_id) s`.execute(db); const { rows: none } = await sql<{ n: number }>`select count(*)::int as n from (select session_id from refresh_tokens group by session_id having count(*) filter (where superseded_at is null) = 0) s`.execute(db); looks++; most = Math.max(most, rows[0]?.n ?? 0); if ((rows[0]?.n ?? 0) > 1) many++; noneLive += none[0]?.n ?? 0; await Bun.sleep(5); } })();
  await Promise.all(Array.from({ length: 6 }, async (_, w) => {
    while (performance.now() < until) {
      let token = await a.issue(user.id); const id = token.sessionId; let stop = false;
      const check = Array.from({ length: 2 }, async () => { while (!stop) { const live = await b.isSessionLive(id); checks++; if (!live && !stop) dead++; } });
      for (let i = 0; i < 25; i++) { const key = `k${w}-${i}`.padEnd(43, 'x'); const [x, y] = await Promise.all([a.rotate(token.token, { refreshKey: key }), b.rotate(token.token, { refreshKey: i % 3 ? key : undefined })]); rotations++; const next = x ?? y; if (!next) throw new Error('갱신이 둘 다 실패'); token = next; }
      stop = true; await Promise.all(check);
      await Promise.all([a.rotate(token.token, { refreshKey: 'z'.repeat(43) }), b.revoke(token.token)]); revoked++; if (await a.isSessionLive(id)) back++;
    }
  })); await look;
  console.log(`## 갱신 ${rotations}, 확인 ${checks} 중 끝났다고 답함 ${dead}, 폐기 ${revoked} 뒤 살아 있음 ${back}; 훑어봄 ${looks}번, 한 세션의 회전되지 않은 행 최대 ${most}, 하나도 없는 세션 ${noneLive}`);
}, 60_000);
