import subprocess,re
M='apps/bff/src/platform/db/migrations.ts'
T='apps/bff/src/platform/db/migrate.test.ts'
src=open(M).read(); t=open(T).read()
TEST='''
  for (const direction of ['up', 'down'] as const) {
    it(`projects를 tasks보다 먼저 잠근다 (${direction})`, async () => {
      const url = await scratchDatabaseUrl();
      const db = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
      const observer = createPostgresMigrationDatabase({ url, timeouts: TIMEOUTS, logger: silentLogger });
      const writer = new pg.Client({ connectionString: url });
      try {
        await migrateToLatest(db, { provider: await migrationsThrough(direction === 'up' ? '0017_projects_user_id_id' : '0018_tasks_own_project') });
        await writer.connect();
        await writer.query('begin');
        await writer.query('delete from projects');
        const all = await migrationsThrough('0018_tasks_own_project').then((p) => p.getMigrations());
        const run = db.transaction().execute((trx) => all['0018_tasks_own_project']?.[direction]?.(trx) ?? Promise.resolve());
        let locks: string[] = [];
        while (locks.length === 0) {
          const { rows } = await sql<{ held: string; waiting: boolean }>`
            select relation::regclass::text as held, not granted as waiting from pg_locks
            where locktype = 'relation' and mode in ('ShareRowExclusiveLock', 'AccessExclusiveLock') and database = (select oid from pg_database where datname = current_database())
          `.execute(observer);
          if (rows.some((r) => r.waiting)) locks = rows.map((r) => `${r.held} ${r.waiting ? '기다림' : '쥠'}`);
        }
        await writer.query('delete from tasks');
        await writer.query('commit');
        await run;
        expect(locks).toEqual(['projects 기다림']);
      } finally {
        await writer.end();
        await Promise.all([db.destroy(), observer.destroy()]);
      }
    });
  }
'''
anchor="describe('0018_tasks_own_project', () => {\n"
assert t.count(anchor)==1
open(T,'w').write(t.replace(anchor,anchor+TEST))
def run(label):
    r=subprocess.run('cd apps/bff && NO_COLOR=1 timeout 300 bun test src/platform/db/migrate.test.ts src/platform/db/migrations.test.ts',shell=True,capture_output=True,text=True)
    o=r.stdout+r.stderr
    print('##',label,'exit',r.returncode); print('\n'.join(l for l in o.splitlines() if re.search(r'^\(fail\)|^ *\d+ (pass|fail)|deadlock|기다림',l)),flush=True)
run('PR 그대로')
L="    await sql`lock table projects in share row exclusive mode`.execute(db);\n"
i=src.index('const migration0018TasksOwnProject'); head,tail=src[:i],src[i:]
j=tail.index('/** 키 이름'); body,rest=tail[:j],tail[j:]
body=re.sub(r"(async (?:up|down)\(db: Kysely<unknown>\): Promise<void> \{\n)",lambda m:m[1]+L,body)
open(M,'w').write(head+body+rest)
run('projects를 먼저 잠금')
open(M,'w').write(src); open(T,'w').write(t)
