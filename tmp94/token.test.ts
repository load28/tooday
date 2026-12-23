import { expect, it } from 'bun:test';
import { sql } from 'kysely';
import { SqlRefreshTokenStore, SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { startRefreshTokenSweep as fresh } from '#bff/modules/auth/refresh-token-sweeper';
import { startRefreshTokenSweep as old } from '#bff/old94/refresh-token-sweeper';
import { lockedJobRunner } from '#bff/platform/db/job-lock';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { ownerDatabase, pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';
import { silentLogger } from '#bff/platform/testing';
async function real(start: any, options: any, rows: number, at: number) {
  const shared = await testDatabase(); const owner = await ownerDatabase();
  const user = await new SqlUserStore(shared).create({ email: 'cmp@tooday.app', password: 'correct-horse-battery', name: 'x', requestId: null } as any);
  await sql`insert into refresh_tokens (token_hash, user_id, session_id, expires_at, absolute_expires_at, session_created_at)
    select 'h' || n, ${user.id}, gen_random_uuid(), now() - interval '1 day', now() - interval '1 day', now() - interval '2 days' from generate_series(1, ${sql.lit(rows)}) n`.execute(owner);
  const db = createPostgresDatabase({ url: pgAppTestUrl, logger: silentLogger, timeouts: { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000, queryResponseTimeoutMs: 30_000 } } as any);
  const store = new SqlRefreshTokenStore({ db, idleTtlMs: 1000, absoluteTtlMs: 1000 });
  const lines: any[] = []; const log = (l: string) => (m: string, f: any) => lines.push([l, m, f]);
  const limits: number[] = []; let closing: Promise<void> | undefined; let job: any;
  job = start({ logger: { info: log('info'), warn: log('warn'), error: log('error') }, intervalMs: 60_000, runJob: lockedJobRunner(db), ...options,
    store: { deleteExpired: (limit: number) => { limits.push(limit); if (limits.length - 1 === at) { job.stop(); closing = db.destroy(); } return store.deleteExpired(limit); } } });
  await job.runNow(); job.stop(); await (closing ?? db.destroy());
  const left = await sql<any>`select count(*)::int as n from refresh_tokens`.execute(owner);
  return { lines, limits, left: left.rows[0].n };
}
it('실제 DB 토큰', async () => {
  for (const rows of [0, 5, 6, 7]) for (const at of [0, 1, 2, 99]) {
    const a = await real(old, { batchSize: 2, maxBatches: 3 }, rows, at); const b = await real(fresh, { limits: { batchSize: 2, maxBatches: 3 } }, rows, at);
    console.log('RESULT 토큰', rows, at, JSON.stringify(a), JSON.stringify(b));
    for (const line of b.lines) if (line[1] === 'refresh_token_sweep_unfinished') { expect(b.limits.length).toBe(3); expect(line[2]).toEqual({ deleted: 6 }); line[1] = 'refresh_tokens_swept'; }
    expect(b).toEqual(a);
  }
}, 120_000);
