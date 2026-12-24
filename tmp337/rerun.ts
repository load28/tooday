import { sql } from 'kysely';
import { Migrator } from 'kysely/migration';
import pg from 'pg';
import { migrateToLatest } from '#bff/platform/db/migrate';
import { StaticMigrationProvider } from '#bff/platform/db/migrations';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';

const base = new URL(process.env.PG_TEST_URL as string);
const all = await new StaticMigrationProvider().getMigrations();
const through = (last: string) => ({ getMigrations: async () => Object.fromEntries(Object.entries(all).filter(([n]) => n <= last)) });
const logger = { info() {}, warn() {}, error() {} } as never;
async function fresh(name: string) {
  const admin = new pg.Client({ connectionString: new URL('/postgres', base).href });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(`/${name}`, base).href;
  const db = createPostgresMigrationDatabase({ url, timeouts: { statementTimeoutMs: 0, idleInTransactionTimeoutMs: 60000, connectTimeoutMs: 5000 }, logger });
  const blocker = new pg.Client({ connectionString: url });
  await blocker.connect();
  return { db, blocker };
}
type D = Awaited<ReturnType<typeof fresh>>['db'];
const see = async (db: D) => {
  const index = await sql`select indisvalid, indisunique from pg_index where indexrelid = to_regclass('projects_user_id_id')`.execute(db);
  const fks = await sql<{ d: string }>`select conname || ' ' || pg_get_constraintdef(oid) as d from pg_constraint where conrelid = 'tasks'::regclass and contype = 'f' order by 1`.execute(db);
  return JSON.stringify({ index: index.rows, fks: fks.rows.map((r) => r.d) });
};
const run = (db: D, provider?: ReturnType<typeof through>) =>
  migrateToLatest(db, provider ? { provider } : {}).then((r) => JSON.stringify(r), (e) => `실패: ${e.message}`);
const USER = '00000000-0000-7000-8000-00000000000a';

for (const table of ['projects', 'tasks'] as const) {
  const { db, blocker } = await fresh(`rerun_${table}`);
  await run(db, through('0016_user_signup_key'));
  await blocker.query(`insert into users (id, email, name, password_hash) values ('${USER}', 'a@x', 'a', 'x')`);
  if (table === 'tasks') await run(db, through('0017_projects_user_id_id'));
  await blocker.query('begin');
  await blocker.query(`lock table ${table} in row exclusive mode`);
  if (table === 'projects') await blocker.query(`insert into projects (id, user_id, name, color, position) values (gen_random_uuid(), '${USER}', 'p', 'blue', 'a0')`);
  const t = Date.now();
  console.log(`## [${table} 쓰기가 열려 있음]`, await run(db), Date.now() - t, 'ms');
  console.log('## 상태', await see(db));
  await blocker.query('commit');
  console.log('## 다시', await run(db));
  console.log('## 상태', await see(db));
  if (table === 'tasks') {
    console.log('## 되돌린 배포의 Job(0016까지 아는 코드)', await run(db, through('0016_user_signup_key')));
    const migrator = new Migrator({ db, provider: new StaticMigrationProvider() });
    for (const disableTransactions of [false, true]) {
      const { error, results } = await migrator.migrateDown({ disableTransactions });
      console.log('## down', JSON.stringify(results), String(error ?? ''));
    }
    console.log('## 상태', await see(db));
    console.log('## 다시 올림', await run(db));
    console.log('## 상태', await see(db));
  }
  await blocker.end();
  await db.destroy();
}
