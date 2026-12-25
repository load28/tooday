import { sql } from 'kysely';
import { SqlTaskReader } from '#bff/modules/task/adapters/sql';
import { createPostgresDatabase, createPostgresMigrationDatabase } from '#bff/platform/db/postgres';

const url = process.env.DATABASE_URL as string;
const timeouts = { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000, queryResponseTimeoutMs: 15_000 };
const logger = { info() {}, warn: console.log, error: console.log } as never;
const owner = createPostgresMigrationDatabase({ url, timeouts, logger });
await sql`insert into users (id, email, name, password_hash) select md5('u'||g)::uuid, g||'@tooday.app', 'u', 'x' from generate_series(1, 200) g`.execute(owner);
await sql`
  insert into tasks (id, user_id, title, date, start_at, duration_min, status, position, deleted_at)
  select gen_random_uuid(), md5('u'||(1 + n % 200))::uuid, 't', to_char(date '2026-12-25' - (n % 1000), 'YYYY-MM-DD'), '09:00', 30,
    case when random() < .9 then 'done' else 'todo' end, 'a0', case when random() < .05 then now() end
  from generate_series(1, 200000) n
`.execute(owner);
await sql`vacuum analyze tasks`.execute(owner);
const scans = async () => {
  await sql`select pg_stat_force_next_flush()`.execute(owner);
  const { rows } = await sql<{ indexrelname: string; idx_scan: string }>`
    select indexrelname, idx_scan from pg_stat_user_indexes where relname = 'tasks' and indexrelname like '%date%' order by 1
  `.execute(owner);
  return rows.map((row) => `${row.indexrelname}=${row.idx_scan}`).join(' ');
};
console.log('[use] before', await scans());
const { rows } = await sql<{ id: string }>`select md5('u5')::uuid as id`.execute(owner);
const db = createPostgresDatabase({ url, poolSize: 1, timeouts, logger });
const reader = new SqlTaskReader(db);
const counts = new Set<number>();
for (let i = 0; i < 12; i++) counts.add((await reader.listOverdue({ userId: rows[0]!.id, before: '2026-12-25', limit: 20 })).count);
await db.destroy();
await Bun.sleep(1_000);
console.log('[use] after 12 listOverdue', await scans(), 'count', [...counts]);
await owner.destroy();
