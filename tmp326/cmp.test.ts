import { writeFileSync } from 'node:fs';
import { expect, it } from 'bun:test';
import * as v from 'valibot';
import { createProjectRequestSchema } from '@tooday/shared';
import { sql } from 'kysely';
import pg from 'pg';
import * as fresh from '#bff/modules/task/adapters/sql';
import * as old from '#bff/modules/task/adapters/sql-old';
import { createPostgresDatabase, type RequestDatabase } from '#bff/platform/db/postgres';
import { ownerDatabase, pgAppTestUrl, testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';
import { silentLogger } from '#bff/platform/testing';

type Impl = typeof fresh;
const SEEDS = Number(process.env.SEEDS ?? 60);
const T = 60_000 * 8;
const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const USERS = [uid(901), uid(902), uid(903)];
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

let names = new Map<string, string>();
const plain = (x: unknown) =>
  (JSON.stringify(x, (_k, y) => (typeof y === 'bigint' ? String(y) : y)) ?? 'undefined')
    .replace(UUID, (id) => {
      if (id.startsWith('00000000')) return id;
      if (!names.has(id)) names.set(id, `NEW${names.size}`);
      return names.get(id) as string;
    })
    .replace(/\d{4}-\d\d-\d\dT\d\d:[\d:.]+Z/g, 'TIME');

const RETURNING = 'returning "id"';
const RETURNING_ROW = 'returning "id", "name", "color", "sync_seq"';
function statement(text: string, values: readonly unknown[] = []): string {
  const m = /^insert into ("\w+") \(([^)]*)\) values \(([^)]*)\)(.*)$/s.exec(text);
  if (!m) return `${text.replace(/\s+/g, ' ').trim()} ${plain(values)}`;
  const given = (m[3] as string).split(', ').map((x) => (x.startsWith('$') ? plain(values[Number(x.slice(1)) - 1]) : x));
  const cols = (m[2] as string).split(', ').map((c, i) => `${c}=${given[i]}`);
  return `insert ${m[1]} {${cols.sort().join(', ')}}${m[4]}`;
}

let sink: ((client: object, line: string) => void) | null = null;
const original = pg.Client.prototype.query;
pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
  const [q, values] = args as [string | { text: string; values?: unknown[] }, unknown];
  const text = typeof q === 'string' ? q : q.text;
  const given = typeof q === 'string' ? (Array.isArray(values) ? values : []) : (q.values ?? []);
  if (sink && !text.includes('pg_stat_activity')) sink(this, statement(text, given));
  return (original as (...a: unknown[]) => unknown).apply(this, args);
} as typeof original;

const answer = (work: Promise<unknown>) =>
  work.then(
    (x) => `= ${plain(x)}`,
    (e) => `! ${e.name} ${e.code} ${e.constraint ?? ''} ${plain(e.message)}`,
  );

async function dump(): Promise<string> {
  const db = await ownerDatabase();
  const tasks = await db.selectFrom('tasks').selectAll().orderBy('user_id').orderBy('sync_seq').orderBy('id').execute();
  const projects = await db.selectFrom('projects').selectAll().orderBy('user_id').orderBy('sync_seq').orderBy('id').execute();
  const counters = await db.selectFrom('sync_counters').selectAll().orderBy('user_id').execute();
  const users = await db.selectFrom('users').select(['id', 'sync_pruned_seq']).orderBy('id').execute();
  const strip = (row: object) => plain({ ...row, created_at: 0, updated_at: 0, deleted_at: 'deleted_at' in row && row.deleted_at !== null });
  return [...tasks, ...projects, ...counters, ...users].map(strip).join('\n');
}

async function open() {
  const db = await testDatabase();
  for (const id of USERS) await db.insertInto('users').values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' }).execute();
  return db;
}

function random(seed: number) {
  let s = seed * 2654435761 + 1;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <X,>(xs: readonly X[]) => xs[int(xs.length)] as X;
  return { int, pick };
}

interface Trace {
  statements: string[];
  answers: string[];
  state: string;
}

const kinds = new Map<string, number>();
const seen = (key: string) => kinds.set(key, (kinds.get(key) ?? 0) + 1);

async function randomRun(impl: Impl, seed: number, counting: boolean): Promise<Trace> {
  names = new Map();
  const { int, pick } = random(seed);
  const db = await open();
  const tasks = new impl.SqlTaskStore(db, 1 + (seed % 5));
  const projects = new impl.SqlProjectStore(db, 1 + (seed % 3));
  const sync = new impl.SqlTaskSyncReader(db);
  const pruner = new impl.SqlTombstonePruner(db);
  const statements: string[] = [];
  const answers: string[] = [];
  const pid = () => uid(100 + int(6));
  const tid = () => uid(200 + int(8));
  const user = () => pick(USERS);
  const day = () => `2026-07-0${1 + int(9)}`;
  const project = (userId: string) => ({ userId, id: int(6) ? pid() : undefined, name: pick(['앱', ' 공백 ', '😀', "'\"\\", 'Ａ']), color: pick(['blue', 'mint', 'gray'] as const) });
  const task = (userId: string) => ({ userId, id: int(6) ? tid() : undefined, title: pick(['일', '둘', '']), projectId: int(2) ? pid() : null, date: day(), startAt: pick(['09:00', '13:30']), durationMin: pick([30, 60, 0]) });
  const softDelete = async (id: string) => {
    const saved = sink;
    sink = null;
    await db.updateTable('projects').set({ deleted_at: new Date() }).where('id', '=', id).where('deleted_at', 'is', null).execute();
    sink = saved;
  };
  const ops: Array<() => { name: string; go: () => Promise<unknown> }> = [
    () => { const x = project(user()); return { name: `프로젝트 ${plain(x)}`, go: () => projects.create(x) }; },
    () => { const x = project(user()); return { name: `프로젝트 ${plain(x)}`, go: () => projects.create(x) }; },
    () => { const x = task(user()); return { name: `업무 ${plain(x)}`, go: () => tasks.create(x) }; },
    () => { const x = task(user()); return { name: `업무 ${plain(x)}`, go: () => tasks.create(x) }; },
    () => { const x = task(user()); return { name: `업무 ${plain(x)}`, go: () => tasks.create(x) }; },
    () => {
      const u = user();
      const batch = Array.from({ length: 2 + int(3) }, () => (int(2) ? { p: project(u) } : { t: task(u) }));
      return { name: `한꺼번에 ${plain(batch)}`, go: () => Promise.all(batch.map((x) => answer(x.p ? projects.create(x.p) : tasks.create(x.t as ReturnType<typeof task>)))) };
    },
    () => { const x = { userId: user(), id: tid(), patch: pick([{ status: 'done' as const }, { title: '새' }, { projectId: null, date: day() }]) }; return { name: `고치기 ${plain(x)}`, go: () => tasks.update(x) }; },
    () => { const x = { userId: user(), id: tid() }; return { name: `지우기 ${plain(x)}`, go: () => tasks.remove(x) }; },
    () => { const id = pid(); return { name: `프로젝트 지움 ${id}`, go: () => softDelete(id) }; },
    () => { const limit = 1 + int(3); return { name: `정리 ${limit}`, go: () => pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 1000), limit }) }; },
    () => { const x = { userId: user(), cursor: int(6), limit: pick([undefined, 1, 2, 5]) }; return { name: `변경 ${plain(x)}`, go: () => sync.changes(x) }; },
    () => { const x = { userId: user(), scope: pick([{ kind: 'range', from: '2026-07-02', to: '2026-07-08' }, { kind: 'project', projectId: pid() }, { kind: 'task', id: tid() }, { kind: 'projects' }] as const) }; return { name: `스냅샷 ${plain(x)}`, go: () => sync.snapshot(x as Parameters<typeof sync.snapshot>[0]) }; },
    () => { const u = user(); return { name: `읽기 ${u}`, go: async () => [await sync.range({ userId: u, from: '2026-07-01', to: '2026-07-05' }), await tasks.countsByProject(u), await tasks.listOverdue({ userId: u, before: '2026-07-07', limit: 2 }), await projects.listByUser(u), await projects.findById({ userId: u, id: pid() }), await tasks.findById({ userId: u, id: tid() })] }; },
  ];
  sink = (_c, line) => statements.push(line);
  for (let i = 0; i < 40; i += 1) {
    const { name, go } = pick(ops)();
    statements.push(`# ${name}`);
    const got = await answer(go());
    answers.push(`${name} ${got}`);
    if (counting) seen(`${name.split(' ')[0]} ${got.startsWith('!') ? got.split(' ').slice(1, 3).join(' ') : '답'}`);
    await Bun.sleep(2);
  }
  sink = null;
  return { statements, answers, state: await dump() };
}

async function gated(impl: Impl, table: 'tasks' | 'projects', scene: string, second: RequestDatabase): Promise<Trace> {
  names = new Map();
  const db = await open();
  const [A, B] = USERS as [string, string];
  const make = (on: RequestDatabase, quota: number) => (userId: string, n: number, label: string) =>
    table === 'tasks'
      ? new impl.SqlTaskStore(on, quota).create({ userId, id: uid(n), title: label, projectId: null, date: '2026-07-04', startAt: '09:00', durationMin: 30 })
      : new impl.SqlProjectStore(on, quota).create({ userId, id: uid(n), name: label, color: 'blue' });
  const lines = new Map<object, string[]>();
  const pod1 = make(db, 2);
  const pod2 = make(second, 2);
  const answers: string[] = [];
  const hold = async (body: (trx: Awaited<ReturnType<typeof begin>>) => Promise<unknown>) => {
    const trx = await begin();
    await body(trx);
    return trx;
  };
  const begin = () => db.startTransaction().execute();
  const lock = (userId: string) => hold((trx) => sql`select pg_advisory_xact_lock(hashtext(${userId}))`.execute(trx));
  const remove = (trx: Awaited<ReturnType<typeof begin>>, n: number) => trx.updateTable(table).set({ deleted_at: new Date() }).where('id', '=', uid(n)).execute();
  const raw = { id: uid(1), user_id: A, position: 'z0', sync_seq: 1 };
  const insertRaw = (trx: Awaited<ReturnType<typeof begin>>) =>
    table === 'tasks'
      ? trx.insertInto('tasks').values({ ...raw, title: '먼저', date: '2026-07-04', start_at: '09:00', duration_min: 30, status: 'todo' }).execute()
      : trx.insertInto('projects').values({ ...raw, name: '먼저', color: 'blue' }).execute();
  sink = (client, line) => lines.set(client, [...(lines.get(client) ?? []), line]);
  if (scene === '두 Pod, 같은 유저, 같은 id') {
    const gate = await lock(A);
    const one = answer(pod1(A, 1, '하나'));
    await waitForLockWaiters(db, 1);
    const two = answer(pod2(A, 1, '둘'));
    await waitForLockWaiters(db, 2);
    await gate.commit().execute();
    answers.push(await one, await two);
  } else if (scene === '두 Pod, 쿼터 한 자리') {
    answers.push(await answer(pod1(A, 1, '찬 것')));
    const gate = await lock(A);
    const one = answer(pod1(A, 2, '하나'));
    await waitForLockWaiters(db, 1);
    const two = answer(pod2(A, 3, '둘'));
    await waitForLockWaiters(db, 2);
    await gate.commit().execute();
    answers.push(await one, await two, await answer(pod2(A, 2, '찬 뒤 재시도')));
  } else if (scene === '남이 넣는 중, 커밋' || scene === '남이 넣는 중, 되돌림') {
    const first = await hold(insertRaw);
    const late = answer(pod1(B, 1, '나중'));
    await waitForLockWaiters(db, 1);
    await (scene.endsWith('커밋') ? first.commit() : first.rollback()).execute();
    answers.push(await late, await answer(pod2(B, 4, '그다음')));
  } else if (scene === '재시도를 기다리는 사이 지워짐') {
    answers.push(await answer(pod1(A, 1, '하나')), await answer(pod1(A, 2, '둘')));
    const gate = await lock(A);
    const retry = answer(pod2(A, 1, '재시도'));
    await waitForLockWaiters(db, 1);
    await remove(gate, 1);
    await gate.commit().execute();
    answers.push(await retry, await answer(pod1(B, 1, '남이')), await answer(pod1(A, 5, '빈자리')));
  } else {
    answers.push(await answer(pod1(A, 1, '하나')), await answer(pod1(A, 2, '둘')), await answer(pod2(A, 3, '쿼터')));
    const gate = await lock(A);
    const waiting = answer(pod2(A, 3, '기다리다 자리 남'));
    await waitForLockWaiters(db, 1);
    await remove(gate, 1);
    await gate.commit().execute();
    answers.push(await waiting, await answer(pod1(A, 6, '또 쿼터')), await answer(pod1(A, 2, '쿼터에서 재시도')));
  }
  sink = null;
  return { statements: [...lines.values()].map((x) => x.join('\n')).sort(), answers, state: await dump() };
}

const SCENES = ['두 Pod, 같은 유저, 같은 id', '두 Pod, 쿼터 한 자리', '남이 넣는 중, 커밋', '남이 넣는 중, 되돌림', '재시도를 기다리는 사이 지워짐', '쿼터를 기다리는 사이 자리 남'];

const tally = { pairs: 0, statements: 0, projectInserts: 0, returningDiffers: 0, otherStatements: 0, answers: 0, answersDiffer: 0, stateDiffer: 0 };
const examples: string[] = [];
function compare(label: string, a: Trace, b: Trace) {
  tally.pairs += 1;
  const lines = (t: Trace) => t.statements.join('\n').split('\n');
  const [x, y] = [lines(a), lines(b)];
  tally.statements += x.length;
  if (x.length !== y.length) { tally.otherStatements += 1; examples.push(`${label}: 줄 수 ${x.length} / ${y.length}`); }
  for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
    const [p, q] = [x[i] as string, y[i] as string];
    const isInsert = p.startsWith('insert "projects"') && p.includes('on conflict');
    if (isInsert) tally.projectInserts += 1;
    if (p === q) continue;
    if (isInsert && p.endsWith(RETURNING) && p.slice(0, -RETURNING.length) + RETURNING_ROW === q) tally.returningDiffers += 1;
    else { tally.otherStatements += 1; if (examples.length < 6) examples.push(`${label}\n  - ${p.slice(0, 220)}\n  + ${q.slice(0, 220)}`); }
  }
  tally.answers += a.answers.length;
  a.answers.forEach((line, i) => { if (line !== b.answers[i]) { tally.answersDiffer += 1; if (examples.length < 6) examples.push(`${label} 답\n  - ${line.slice(0, 260)}\n  + ${b.answers[i]?.slice(0, 260)}`); } });
  if (a.state !== b.state) { tally.stateDiffer += 1; if (examples.length < 6) examples.push(`${label} 남은 행이 다르다`); }
}

it('전후를 견준다', async () => {
  const [a, b] = [old as unknown as Impl, fresh];
  const second = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 5, timeouts: { statementTimeoutMs: 10_000, idleInTransactionTimeoutMs: 10_000, connectTimeoutMs: 5_000, queryResponseTimeoutMs: 30_000 }, logger: silentLogger });
  if (process.env.SELF) compare('자기 자신', await randomRun(a, 1, false), await randomRun(a, 1, false));
  for (let seed = 1; seed <= SEEDS; seed += 1) compare(`씨앗 ${seed}`, await randomRun(a, seed, true), await randomRun(b, seed, false));
  for (const table of ['tasks', 'projects'] as const) for (const scene of SCENES) {
    const before = await gated(a, table, scene, second);
    if (process.env.SHOW) console.log(`[${table}] ${scene}\n  ${before.answers.map((x) => x.slice(0, 150)).join('\n  ')}`);
    compare(`${table} ${scene}`, before, await gated(b, table, scene, second));
  }
  await second.destroy();
  if (process.env.SHOW) {
    console.log([...kinds].sort().map(([k, n]) => `${n}\t${k}`).join('\n'));
    for (const [label, raw] of [['짝 없는 서러게이트', { id: uid(1), name: '앱\ud83d', color: 'blue' }], ['대문자 id', { id: 'ABCDEF00-0000-7000-8000-00000000000A', name: '앱', color: 'blue' }], ['조합형 글자', { id: uid(3), name: '\u1100\u1161', color: 'blue' }]] as const) {
      const parsed = v.safeParse(createProjectRequestSchema, raw);
      for (const [way, input] of [['요청 스키마를 지난 값', parsed.output], ['저장소에 바로', raw]] as const) for (const [who, impl] of [['옛', a], ['새', b]] as const) {
        const db = await open();
        const got = await new impl.SqlProjectStore(db, 9).create({ userId: USERS[0] as string, ...(input as typeof raw) }).then((x) => JSON.stringify(x), String);
        const listed = JSON.stringify(await new impl.SqlProjectStore(db, 9).listByUser(USERS[0] as string));
        console.log(`${label} | 통과 ${parsed.success} | ${way} | ${who} | 답 ${got} | 목록 ${listed}`);
      }
    }
  }
  console.log(`RESULT ${JSON.stringify(tally)}`);
  for (const x of examples.slice(0, process.env.SHOW ? 6 : 1)) console.log(`EX ${x}`);
  writeFileSync('/tmp/tally.json', JSON.stringify(tally));
  expect(tally.pairs).toBeGreaterThan(0);
}, T);
