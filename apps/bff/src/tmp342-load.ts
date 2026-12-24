import { sql } from 'kysely';
import pg from 'pg';
import { migrateToLatest } from '#bff/platform/db/migrate';
import { StaticMigrationProvider } from '#bff/platform/db/migrations';
import { createPostgresMigrationDatabase } from '#bff/platform/db/postgres';
import { migrateToLatest as oldMigrate } from '#bff/platform/db/tmp342-old';

const base = process.env.PG_TEST_URL!;
const seconds = Number(process.argv[2] ?? 25);
const silent = { info() {}, warn() {}, error() {} };
const N = 8;
const id = (n: number) => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const real = await new StaticMigrationProvider().getMigrations();
class Done extends Error {}

const FK = 'alter table tasks add constraint n_fk foreign key (user_id, project_id) references projects (user_id, id) on delete set null (project_id) not valid';
const BODIES: Record<string, string> = {
  'add-fk': FK,
  'drop-fk': 'alter table tasks drop constraint tasks_user_id_project_id_fkey',
  'add-column': 'alter table tasks add column extra int',
};

async function round(runner: 'old' | 'new', body: string, holder: 'none' | 'read' | 'vacuum') {
  const name = `load_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`create database ${name}`);
  const url = new URL(base);
  url.pathname = `/${name}`;
  const connect = async () => {
    const c = new pg.Client({ connectionString: url.toString() });
    await c.connect();
    return c;
  };
  const mdb = createPostgresMigrationDatabase({
    url: url.toString(),
    timeouts: { statementTimeoutMs: 0, idleInTransactionTimeoutMs: 60_000, connectTimeoutMs: 10_000 },
    logger: silent,
  });
  await migrateToLatest(mdb, { logger: silent });
  const pid = (await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(mdb)).rows[0]!.pid;
  const seed = await connect();
  for (let u = 1; u <= N; u += 1) await seed.query(`insert into users(id,email,name,password_hash) values ('${id(u)}','${u}@x','n','p')`);
  const stopAt = Date.now() + seconds * 1000;
  const out = { app: 0, withMigration: 0, amongApp: 0, other: 0, appMax: 0, applied: 0, yields: 0, retried: 0, maxTries: 0, migrationMax: 0 };
  const others = new Set<string>();

  async function app(kind: string) {
    const c = await connect();
    while (Date.now() < stopAt) {
      const u = id(1 + Math.floor(Math.random() * N));
      const pick = kind === 'write' ? ['task', 'loose', 'project', 'remove', 'remove'][Math.floor(Math.random() * 5)]! : kind;
      const lock = `select pg_advisory_xact_lock(hashtext('${u}'))`;
      const count = `insert into sync_counters values ('${u}',1) on conflict (user_id) do update set seq=sync_counters.seq+1`;
      const task = (p: string) =>
        `insert into tasks(id,user_id,project_id,title,date,start_at,duration_min,status,position) values (gen_random_uuid(),'${u}',${p},'t','2026-07-01','09:00',30,'todo','a')`;
      const steps: Record<string, string[]> = {
        task: [lock, `select count(*) from tasks where user_id='${u}'`, count, task(`(select id from projects where user_id='${u}' limit 1)`)],
        loose: [lock, count, task('null')],
        project: [lock, `select count(*) from projects where user_id='${u}'`, count, `insert into projects(id,user_id,name,color,position) values (gen_random_uuid(),'${u}','p','blue','z')`],
        remove: [lock, `select count(*) from tasks where user_id='${u}'`, count, `update tasks set deleted_at=now() where id=(select id from tasks where user_id='${u}' and deleted_at is null limit 1)`],
        del: [`delete from users where id='${u}'`, `insert into audit_events(id,event,user_id) values (gen_random_uuid(),'e','${u}')`],
        snap: [`select count(*) from tasks where user_id='${u}'`, `select count(*) from projects where user_id='${u}'`],
      };
      const t = performance.now();
      try {
        await c.query('begin');
        for (const s of steps[pick]!) {
          await c.query(s);
          await Bun.sleep(1);
        }
        await c.query('commit');
      } catch (e) {
        const error = e as pg.DatabaseError;
        if (error.code === '40P01') {
          if (new RegExp(`\\b${pid}\\b`).test(error.detail ?? '')) out.withMigration += 1;
          else out.amongApp += 1;
        } else if (error.code !== '23503') {
          out.other += 1;
          others.add(error.message.slice(0, 80));
        }
        await c.query('rollback');
      }
      out.app += 1;
      out.appMax = Math.max(out.appMax, performance.now() - t);
      if (pick === 'del') await c.query(`insert into users(id,email,name,password_hash) values ('${u}','${u}@x','n','p') on conflict do nothing`);
      if (pick !== 'snap') await Bun.sleep(10);
    }
    await c.end();
  }

  async function hold() {
    const c = await connect();
    while (Date.now() < stopAt) {
      await c.query(
        holder === 'read'
          ? 'begin; select count(*) from tasks; select pg_sleep(3); commit'
          : 'begin; lock table tasks in share update exclusive mode; select pg_sleep(3); commit',
      );
      await Bun.sleep(1000);
    }
    await c.end();
  }

  async function migrate() {
    const next = {
      async up(db: Parameters<NonNullable<(typeof real)[string]>['up']>[0]) {
        await sql.raw(BODIES[body]!).execute(db);
        throw new Done();
      },
    };
    const provider = { getMigrations: async () => ({ ...real, '9999_next': next }) };
    while (Date.now() < stopAt) {
      let tries = 0;
      const t = performance.now();
      for (let done = false; !done && Date.now() < stopAt; ) {
        tries += 1;
        try {
          if (runner === 'old') await oldMigrate(mdb, { provider });
          else
            await migrateToLatest(mdb, {
              logger: { ...silent, warn: () => { out.yields += 1; tries += 1; } },
              provider,
              yieldRetry: { waitsMs: Array(1000).fill(50), sleep: Bun.sleep },
            });
        } catch (error) {
          if (error instanceof Done) {
            out.applied += 1;
            if (tries > 1) out.retried += 1;
            done = true;
          } else {
            out.yields += 1;
            await Bun.sleep(50);
          }
        }
      }
      out.maxTries = Math.max(out.maxTries, tries);
      out.migrationMax = Math.max(out.migrationMax, performance.now() - t);
      await Bun.sleep(50);
    }
  }

  await Promise.all([
    ...Array.from({ length: 6 }, () => app('write')),
    app('del'), app('del'), app('snap'), app('snap'),
    migrate(),
    ...(holder === 'none' ? [] : [hold()]),
  ]);
  await seed.end();
  await mdb.destroy();
  await admin.query(`drop database ${name} with (force)`);
  await admin.end();
  console.log('##', runner, body, holder, JSON.stringify({ ...out, appMax: Math.round(out.appMax), migrationMax: Math.round(out.migrationMax) }), [...others]);
}

for (const [body, holder] of [['drop-fk', 'none'], ['add-fk', 'none'], ['add-column', 'read'], ['add-column', 'vacuum']] as const)
  for (const runner of ['old', 'new'] as const) await round(runner, body, holder);
