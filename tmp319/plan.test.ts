import { it } from 'bun:test';
import { sql } from 'kysely';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { SqlRefreshTokenStore as Main } from '#bff/modules/auth/adapters/sql-main';
import { testDatabase } from '#bff/platform/db/testing';
it('plans', async () => {
  const admin = new Bun.SQL(process.env.PG_TEST_URL ?? '');
  const db = await testDatabase();
  const users = new SqlUserStore(db);
  const user = await users.create({ email: 'p@tooday.app', password: 'password123', name: 'p', requestId: null });
  const store = new SqlRefreshTokenStore({ db, idleTtlMs: 14 * 86_400_000, absoluteTtlMs: 90 * 86_400_000, reuseGraceMs: 20_000 });
  const { rows: idx } = await sql<{ indexdef: string }>`select indexdef from pg_indexes where tablename = 'refresh_tokens'`.execute(db);
  for (const i of idx) console.log(`## ${i.indexdef}`);
  await admin.unsafe('alter table refresh_tokens set (autovacuum_enabled = off)');
  const fill = async (sessions: number, each: number, expires: string) => {
    await sql`insert into refresh_tokens (token_hash, user_id, session_id, expires_at, absolute_expires_at, superseded_at, session_created_at)
      select md5(random()::text) || md5(random()::text), ${user.id}, s.id, now() + ${sql.raw(expires)} + n * interval '1 minute', now() + interval '60 days', case when n = ${each} then null else now() end, now()
      from (select gen_random_uuid() as id from generate_series(1, ${sessions})) s, generate_series(1, ${each}) n`.execute(db);
  };
  const big = async (rows: number) => {
    const t = await store.issue(user.id);
    await sql`insert into refresh_tokens (token_hash, user_id, session_id, expires_at, absolute_expires_at, superseded_at, session_created_at)
      select md5(random()::text) || md5(random()::text), ${user.id}, ${t.sessionId}, now() + interval '1 day' + n * interval '1 second', now() + interval '60 days', now(), now() from generate_series(1, ${rows}) n`.execute(db);
    return t.sessionId;
  };
  const explain = async (label: string, id: string) => {
    for (const [name, where] of [['main', sql`absolute_expires_at > ${new Date()}`], ['pr', sql`superseded_at is null and expires_at > ${new Date()}`], ['fix', sql`superseded_at is null`]] as const) {
      const { rows } = await sql<Record<string, string>>`explain (analyze, buffers) select token_hash from refresh_tokens where session_id = ${id} and ${where}`.execute(db);
      const text = rows.map((r) => Object.values(r)[0] ?? '');
      console.log(`## ${label} ${name}: ${text.filter((l) => /Scan|Bitmap|Execution|Buffers: shared|Removed/.test(l)).map((l) => l.trim().replace(/\(cost.*?\) /, '')).slice(0, 7).join(' | ')}`);
    }
    for (const [name, st] of [['main', new Main({ db, idleTtlMs: 1, absoluteTtlMs: 1, reuseGraceMs: 0 })], ['new', store]] as const) {
      const times: number[] = [];
      for (let i = 0; i < 200; i += 1) { const t = performance.now(); if (!(await st.isSessionLive(id))) throw new Error('dead'); times.push(performance.now() - t); }
      times.sort((a, b) => a - b);
      console.log(`## ${label} ${name} isSessionLive p50 ${times[100]?.toFixed(2)}ms`);
    }
  };
  await fill(250, 1344, "interval '1 day'");
  const [small, mid, large] = [(await store.issue(user.id)).sessionId, await big(1344), await big(20_000)];
  for (const when of ['no stats', 'analyzed']) {
    if (when === 'analyzed') await admin.unsafe('analyze refresh_tokens');
    await explain(`${when} rows=1`, small);
    await explain(`${when} rows=1344`, mid);
    await explain(`${when} rows=20000`, large);
  }
  await admin.unsafe('truncate refresh_tokens');
  await fill(250, 1344, "interval '-30 days'");
  await admin.unsafe('analyze refresh_tokens');
  const after = [await big(1344), await big(20_000)] as const;
  await fill(20, 1344, "interval '1 day'");
  await explain('stats from when all rows were expired, rows=1344', after[0]);
  await explain('stats from when all rows were expired, rows=20000', after[1]);
  await fill(230, 1344, "interval '1 day'");
  await explain('same, 34만 live rows added, rows=1344', after[0]);
  await admin.close();
}, 240_000);
