import { expect, it } from 'bun:test';
import { appendFileSync } from 'node:fs';
import pg from 'pg';
import { sql } from 'kysely';
import { postJson, setup, setupSql, signup, type TestApp, trpcPath } from '#bff/app.fixture';
import { ownerDatabase, pgAppTestUrl } from '#bff/platform/db/testing';
import { authHeader, signupOther } from '#bff/task.fixture';

const OUT = process.env.OUT as string;
const uuid = (kind: string, n: number) => `${kind}0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
let seed = 396;
const rand = (n: number) => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return Math.floor((seed / 2147483648) * n);
};
const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);

const sent: { text: string; values: unknown[] }[] = [];
let recording = false;
const original = pg.Client.prototype.query;
pg.Client.prototype.query = function (this: pg.Client, ...args: any[]) {
  if (recording) {
    const [q, v] = args;
    sent.push(typeof q === 'string' ? { text: q, values: v ?? [] } : { text: q.text, values: q.values ?? v ?? [] });
  }
  return (original as any).apply(this, args);
} as any;

async function seedTasks(app: TestApp, token: string, k: { p: string; t: string }, count: number) {
  const post = async (path: string, input: unknown) => {
    const res = await app.request(trpcPath(path), postJson({ input, headers: authHeader(token) }));
    if (res.status !== 200) throw new Error(`${path} ${res.status} ${await res.text()}`);
  };
  for (let i = 0; i < 4; i++) await post('task.createProject', { id: uuid(k.p, i), name: `p${i}`, color: 'blue' });
  for (let i = 0; i < count; i++)
    await post('task.create', {
      id: uuid(k.t, i),
      title: `t${i}`,
      projectId: [null, uuid(k.p, 0), uuid(k.p, 1), uuid(k.p, 2)][rand(4)],
      date: day(rand(20)),
      startAt: `${String(9 + rand(4)).padStart(2, '0')}:00`,
      durationMin: 30,
    });
  for (let i = 0; i < count; i += 9) await post('task.delete', { id: uuid(k.t, i) });
  for (let i = 1; i < count; i += 7) if (i % 9) await post('task.update', { id: uuid(k.t, i), patch: { status: 'done' } });
}

const CASES: [string, string, unknown][] = [];
for (let i = 0; i < 40; i++) {
  const from = rand(20);
  const input = { from: day(from), to: day(from + rand(8)) };
  CASES.push([`range#${i}`, 'task.range', input], [`snapshot(range)#${i}`, 'task.snapshot', { kind: 'range', ...input }]);
}
for (let i = 0; i < 4; i++) CASES.push([`project#${i}`, 'task.snapshot', { kind: 'project', projectId: uuid('a', i) }]);
CASES.push(['project 남의 것', 'task.snapshot', { kind: 'project', projectId: uuid('c', 0) }]);
CASES.push(['project 없는 것', 'task.snapshot', { kind: 'project', projectId: uuid('e', 0) }]);
for (let i = 0; i < 30; i++) CASES.push([`task#${i}`, 'task.snapshot', { kind: 'task', id: uuid('b', i) }]);
CASES.push(['task 남의 것', 'task.snapshot', { kind: 'task', id: uuid('d', 1) }]);
CASES.push(['task 없는 것', 'task.snapshot', { kind: 'task', id: uuid('f', 1) }]);
CASES.push(['projects', 'task.snapshot', { kind: 'projects' }]);
CASES.push(['range 거꾸로', 'task.range', { from: day(5), to: day(1) }]);
CASES.push(['snapshot(range) 거꾸로', 'task.snapshot', { kind: 'range', from: day(5), to: day(1) }]);
CASES.push(['range에 kind를 실음', 'task.range', { kind: 'projects', from: day(1), to: day(9) }]);
CASES.push(['모르는 종류', 'task.snapshot', { kind: 'unfinished' }]);

const bySystem: Record<string, string[]> = {};

it.each(['memory', 'sql'])('%s', async (backend) => {
  seed = 7;
  const quiet = { quotas: { maxTasks: 100_000, maxProjects: 1_000 } } as any;
  const { app } = backend === 'sql' ? await setupSql() : setup();
  const me = await signup(app);
  const other = await signupOther(app);
  await seedTasks(app, me.token, { p: 'a', t: 'b' }, 160);
  await seedTasks(app, other.token, { p: 'c', t: 'd' }, 40);
  if (backend === 'sql') {
    const owner = await ownerDatabase();
    await sql`insert into users(id,email,name,password_hash) select gen_random_uuid(), 'u'||g||'@x.app','u','x' from generate_series(1,60) g`.execute(owner);
    await sql`insert into tasks(id,user_id,title,date,start_at,duration_min,status,version,sync_seq,position) select gen_random_uuid(), u.id,'x','2026-12-01'::date+(g%40),'09:00',30,'todo',1,g,'a'||g from users u, generate_series(1,400) g where u.name='u'`.execute(owner).catch(async (e) => {
      console.log('bulk', String(e));
      const { rows } = await sql`select column_name,data_type,is_nullable,column_default from information_schema.columns where table_name='tasks'`.execute(owner);
      console.log(JSON.stringify(rows));
      throw e;
    });
    await sql`analyze`.execute(owner);
  }
  const mask = (s: string) =>
    s.replaceAll(me.user.id, 'ME').replaceAll(other.user.id, 'OTHER').replace(/"requestId":"[^"]+"/g, '').replace(/"stack":"(?:[^"\\]|\\.)*"/g, '');
  const app2 = new pg.Client({ connectionString: pgAppTestUrl });
  if (backend === 'sql') await app2.connect();
  const lines: string[] = [];
  for (const [name, path, input] of CASES) {
    sent.length = 0;
    recording = true;
    const res = await app.request(`${trpcPath(path)}?input=${encodeURIComponent(JSON.stringify(input))}`, {
      headers: authHeader(me.token),
    });
    const body = await res.text();
    recording = false;
    lines.push(`${backend} ${name} | ${res.status} | ${mask(body)}`);
    const queries = [...sent];
    for (const { text, values } of queries) {
      lines.push(`  SQL ${text} ${mask(JSON.stringify(values))}`);
      if (!/^select/i.test(text)) continue;
      const { rows } = await app2.query(`explain (costs off) ${text}`, values as any[]);
      lines.push(`  PLAN ${mask(rows.map((r: any) => r['QUERY PLAN'].trim()).join(' / '))}`);
    }
    bySystem[name] = [...(bySystem[name] ?? []), `${res.status} ${res.status === 200 ? JSON.stringify(JSON.parse(body).result.data) : ''}`];
  }
  if (backend === 'sql') await app2.end();
  appendFileSync(OUT, `${lines.join('\n')}\n`);
  expect(lines.length).toBeGreaterThan(CASES.length - 1);
}, 120_000);
