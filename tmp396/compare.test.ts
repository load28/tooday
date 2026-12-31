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


const MAIN = '/tmp/main/apps/bff/src';
async function mainSqlApp(db: any, config: any) {
  const [{ testApp }, auth, task, user] = await Promise.all([
    import(`${MAIN}/testing.ts`),
    import(`${MAIN}/modules/auth/adapters/sql.ts`),
    import(`${MAIN}/modules/task/adapters/sql.ts`),
    import(`${MAIN}/modules/user/adapters/sql.ts`),
  ]);
  if ('range' in task.SqlTaskSyncReader.prototype !== true) throw new Error('main이 아니다');
  return testApp({
    config,
    users: new auth.SqlUserStore(db),
    userReader: new user.SqlUserReader(db),
    refreshTokens: new auth.SqlRefreshTokenStore({
      db,
      idleTtlMs: config.refreshIdleTtlMs,
      absoluteTtlMs: config.refreshAbsoluteTtlMs,
      reuseGraceMs: config.refreshReuseGraceMs,
    }),
    tasks: new task.SqlTaskStore(db, config.quotas),
    projects: new task.SqlProjectStore(db, config.quotas),
    taskSync: new task.SqlTaskSyncReader(db),
  }) as TestApp;
}

const clean = (s: string, me: string) =>
  s
    .replaceAll(me, 'ME')
    .replace(/"requestId":"[^"]+"/g, '')
    .replace(/"stack":"(?:[^"\\\\]|\\\\.)*"/g, '');

async function read(app: TestApp, me: { token: string; id: string }, path: string, input: unknown) {
  sent.length = 0;
  recording = true;
  const res = await app.request(`${trpcPath(path)}?input=${encodeURIComponent(JSON.stringify(input))}`, {
    headers: authHeader(me.token),
  });
  const body = await res.text();
  recording = false;
  return { status: res.status, body: clean(body, me.id), sql: sent.map((q) => ({ ...q })) };
}

async function seeded(app: TestApp) {
  seed = 7;
  const me = await signup(app);
  const other = await signupOther(app);
  await seedTasks(app, me.token, { p: 'a', t: 'b' }, 160);
  await seedTasks(app, other.token, { p: 'c', t: 'd' }, 40);
  return { token: me.token, id: me.user.id };
}

const unordered = (body: string) => {
  const { data } = JSON.parse(body).result;
  const key = (t: any) => `${t.date} ${t.startAt} ${t.id}`;
  const times = data.tasks.map((t: any) => `${t.date} ${t.startAt}`);
  return JSON.stringify([times, data.tasks.toSorted((a: any, b: any) => (key(a) < key(b) ? -1 : 1)), data.projects, data.cursor]);
};

it('main과 T396', async () => {
  const branch = await setupSql();
  const me = await seeded(branch.app);
  const main = await mainSqlApp(branch.db, branch.config);
  const { memoryStores, testApp } = await import(`${MAIN}/testing.ts`);
  const memory = { branch: setup(), main: testApp({ config: branch.config, ...memoryStores(branch.config) }) as TestApp };
  const inBranch = await seeded(memory.branch.app);
  const inMain = await seeded(memory.main);

  const owner = await ownerDatabase();
  await sql`insert into users(id,email,name,password_hash) select gen_random_uuid(), 'u'||g||'@x.app','u','x' from generate_series(1,60) g`.execute(owner);
  await sql`insert into tasks(id,user_id,title,date,start_at,duration_min,status,version,sync_seq,position) select gen_random_uuid(), u.id,'x','2026-12-01'::date+(g%40),'09:00',30,'todo',1,g,'a'||g from users u, generate_series(1,400) g where u.name='u'`.execute(owner);
  await sql`vacuum analyze`.execute(owner);

  const explain = new pg.Client({ connectionString: pgAppTestUrl });
  await explain.connect();
  const planOf = async ({ text, values }: { text: string; values: unknown[] }) =>
    /^select/i.test(text)
      ? (await explain.query(`explain (costs off) ${text}`, values as any[])).rows.map((r: any) => r['QUERY PLAN']).join('\n')
      : text;
  const count = { 요청: 0, '업무가 있는 답': 0, SQL: 0, 계획: 0, '답이 다름': 0, 'SQL이 다름': 0, '계획이 다름': 0, '메모리 답이 다름': 0, '두 저장소가 다름(같은 시각의 순서 제외)': 0 };
  const status: Record<number, number> = {};
  for (const [name, path, input] of CASES) {
    const a = await read(main, me, path, input);
    const b = await read(branch.app, me, path, input);
    const ma = await read(memory.main, inMain, path, input);
    const mb = await read(memory.branch.app, inBranch, path, input);
    count.요청 += 1;
    status[b.status] = (status[b.status] ?? 0) + 1;
    if (b.body.includes('"tasks":[{')) count['업무가 있는 답'] += 1;
    if (a.status !== b.status || a.body !== b.body) count['답이 다름'] += 1;
    if (ma.status !== mb.status || ma.body !== mb.body) count['메모리 답이 다름'] += 1;
    if (b.status === 200 && unordered(b.body) !== unordered(mb.body)) count['두 저장소가 다름(같은 시각의 순서 제외)'] += 1;
    count.SQL += b.sql.length;
    if (JSON.stringify(a.sql) !== JSON.stringify(b.sql)) count['SQL이 다름'] += 1;
    const [pa, pb] = [await Promise.all(a.sql.map(planOf)), await Promise.all(b.sql.map(planOf))];
    count.계획 += b.sql.filter(({ text }) => /^select/i.test(text)).length;
    if (JSON.stringify(pa) !== JSON.stringify(pb)) count['계획이 다름'] += 1;
    if (/(#0|projects)$/.test(name)) console.log(`M| ${name}: ${b.sql.map(({ text }) => text.replace(/^select .* from ("\w+").*$/, 'select $1')).join(' → ')}`);
  }
  await explain.end();
  console.log(`M| ${JSON.stringify(count)} 상태 ${JSON.stringify(status)}`);
  expect(count.요청).toBe(CASES.length);
}, 120_000);
