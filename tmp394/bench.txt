import { sql } from 'kysely';
import { SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { ownerDatabase, testDatabase } from '#bff/platform/db/testing';
import { it } from 'bun:test';
it('bench', async () => {
  const db = await testDatabase(); const owner = await ownerDatabase();
  await sql`insert into users (id,email,name,password_hash) select md5('u'||g)::uuid,'u'||g||'@example.com','u','x' from generate_series(1,500) g`.execute(owner);
  await sql`insert into sync_counters select id, 1000 from users`.execute(owner);
  await sql`insert into projects (id,user_id,name,color,position,sync_seq) select md5('p'||u||'-'||p)::uuid, md5('u'||u)::uuid,'p','blue','a0',p from generate_series(1,500) u, generate_series(1,12) p`.execute(owner);
  await sql`insert into tasks (id,user_id,title,date,start_at,duration_min,status,position,sync_seq) select gen_random_uuid(), md5('u'||(1+n%500))::uuid,'title','2026-07-04','09:00',30,'todo','a0',13+n%988 from generate_series(0,299999) n`.execute(owner);
  await sql`update tasks set sync_seq=1000 where id in (select distinct on (user_id) id from tasks)`.execute(owner);
  await sql`vacuum analyze`.execute(owner);
  const ids = (await owner.selectFrom('users').select('id').execute()).map((r) => r.id);
  const reader = new SqlTaskSyncReader(db);
  for (const round of [0, 1]) for (const [name, cursor, limit] of [['바뀐 것 없음', 1000, 1000], ['하나 바뀜', 999, 1000], ['페이지를 넘김', 100, 500]] as const) {
    let n = 0; const end = performance.now() + 3000;
    await Promise.all(Array.from({ length: 10 }, async () => { while (performance.now() < end) { await reader.changes({ userId: ids[n++ % ids.length]!, cursor, limit }); } }));
    if (round) console.log(`BENCH ${name}: ${Math.round(n / 3)}/s`);
  }
}, 60_000);
