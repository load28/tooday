import { expect, it } from 'bun:test';
import pg from 'pg';
import { InMemoryTaskDatabase, InMemoryProjectStore, InMemoryTaskStore, InMemoryTaskSyncReader } from '#bff/modules/task/adapters/memory';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader } from '#bff/modules/task/adapters/sql';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { testDatabase } from '#bff/platform/db/testing';

const MAIN = '/tmp/main/apps/bff/src/modules/task/adapters';
const id = (k: string, n: number) => `${k}0000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ME = id('1', 1), OTHER = id('1', 2), EMPTY = id('1', 3), NOBODY = id('1', 9);
const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);
let seed = 415;
const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };

let rec: string[] | null = null;
const q = pg.Client.prototype.query as any;
(pg.Client.prototype as any).query = function (...a: any[]) {
  const t = a[0];
  rec?.push(typeof t === 'string' ? `${t} ${JSON.stringify(a[1] ?? [])}` : `${t.text} ${JSON.stringify(t.values ?? a[1] ?? [])}`);
  return q.apply(this, a);
};

type S = any;
async function write(s: { tasks: S; projects: S }) {
  seed = 415;
  for (const [u, p, t, n] of [[ME, 'a', 'b', 240], [OTHER, 'c', 'd', 60]] as const) {
    for (let i = 0; i < 6; i++) await s.projects.create({ userId: u, id: id(p, i), name: `p${i}`, color: 'blue' });
    for (let i = 0; i < n; i++) {
      const pr = i < 5 ? 4 : rand(4);
      await s.tasks.create({ userId: u, id: id(t, i), title: `t${i}`, projectId: pr === 3 ? null : id(p, pr), date: day(rand(12) + (rand(3) ? 0 : 6)), startAt: `${String(9 + rand(3)).padStart(2, '0')}:00`, durationMin: 30 });
    }
    for (let i = 0; i < 5; i++) await s.tasks.remove({ userId: u, id: id(t, i) });
    for (let i = 5; i < n; i += 6) await s.tasks.remove({ userId: u, id: id(t, i) });
    for (let i = 6; i < n; i += 4) if ((i - 5) % 6) await s.tasks.update({ userId: u, id: id(t, i), patch: { status: 'done', startAt: '10:00' } });
  }
}
const SCOPES: [string, any][] = [
  ['range 전부', { kind: 'range', from: day(-30), to: day(60) }],
  ['range 하루', { kind: 'range', from: day(3), to: day(3) }],
  ['range 첫날까지', { kind: 'range', from: day(-9), to: day(0) }],
  ['range 업무가 없는 날', { kind: 'range', from: day(40), to: day(41) }],
  ['range 거꾸로', { kind: 'range', from: day(9), to: day(1) }],
  ['range 형식이 틀림', { kind: 'range', from: 'x', to: 'y' }],
  ...Array.from({ length: 25 }, (_, i): [string, any] => [`range 임의${i}`, { kind: 'range', from: day(i % 12), to: day((i % 12) + (i % 5)) }]),
  ...Array.from({ length: 4 }, (_, i): [string, any] => [`project ${i}`, { kind: 'project', projectId: id('a', i) }]),
  ['project 업무가 모두 지워짐', { kind: 'project', projectId: id('a', 4) }],
  ['project 빈 것', { kind: 'project', projectId: id('a', 5) }],
  ['project 지워짐(업무는 남음)', { kind: 'project', projectId: id('a', 2) }],
  ['project 남의 것', { kind: 'project', projectId: id('c', 0) }],
  ['project 없음', { kind: 'project', projectId: id('e', 0) }],
  ['project uuid 아님', { kind: 'project', projectId: 'nope' }],
  ['task 있음', { kind: 'task', id: id('b', 7) }],
  ['task 끝남', { kind: 'task', id: id('b', 6) }],
  ['task 지워짐', { kind: 'task', id: id('b', 0) }],
  ['task 남의 것', { kind: 'task', id: id('d', 7) }],
  ['task 없음', { kind: 'task', id: id('f', 0) }],
  ['task uuid 아님', { kind: 'task', id: 'nope' }],
  ['projects', { kind: 'projects' }],
];
const answer = async (read: () => Promise<unknown>) => {
  rec = [];
  const a = await read().then((v) => JSON.stringify(v), (e: any) => `ERR ${e?.name} ${e?.code} ${e?.message}`);
  const s = rec; rec = null;
  return { a, s: JSON.stringify(s), n: s.length };
};

it('main과 6c79273', async () => {
  const { SqlTaskSyncReader: MainSql } = await import(`${MAIN}/sql.ts`);
  const { InMemoryTaskSyncReader: MainMem } = await import(`${MAIN}/memory.ts`);
  expect('range' in MainSql.prototype && !('range' in SqlTaskSyncReader.prototype)).toBe(true);
  const db = await testDatabase();
  await db.insertInto('users').values([ME, OTHER, EMPTY].map((u) => ({ id: u, email: `${u}@x.app`, name: 'u', password_hash: 'x' }))).execute();
  await write({ tasks: new SqlTaskStore(db, DEFAULT_USER_QUOTAS), projects: new SqlProjectStore(db, DEFAULT_USER_QUOTAS) });
  await db.updateTable('projects').set({ deleted_at: new Date() }).where('id', '=', id('a', 2)).execute();
  const mem = new InMemoryTaskDatabase();
  await write({ tasks: new InMemoryTaskStore(mem, DEFAULT_USER_QUOTAS), projects: new InMemoryProjectStore(mem, DEFAULT_USER_QUOTAS) });
  (mem.tables.projects.get(id('a', 2)) as any).deletedAt = 1;
  const c: Record<string, number> = {};
  const add = (k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };
  for (const userId of [ME, OTHER, EMPTY, NOBODY]) for (const [name, scope] of SCOPES) for (const [w, M, P] of [['sql', new MainSql(db), new SqlTaskSyncReader(db)], ['memory', new MainMem(mem), new InMemoryTaskSyncReader(mem)]] as const) {
    const p = await answer(() => P.snapshot({ userId, scope }));
    const { kind, ...range } = scope;
    const mains = [['snapshot', () => M.snapshot({ userId, scope })], ...(kind === 'range' ? [['range', () => M.range({ userId, ...range })]] : [])] as [string, () => Promise<unknown>][];
    for (const [how, read] of mains) {
      const m = await answer(read);
      add(`${w} 견줌`); add(`${w} SQL`, p.n); add(`${w} 답이 다름`, m.a === p.a ? 0 : 1); add(`${w} SQL이 다름`, m.s === p.s ? 0 : 1);
      if (m.a !== p.a || m.s !== p.s) console.log(`M| 다름 ${w} ${how} ${name}\n  ${m.a.slice(0, 200)} ${m.s}\n  ${p.a.slice(0, 200)} ${p.s}`);
    }
    if (p.a.startsWith('ERR')) { add(`${w} 오류`); if (userId === ME) console.log(`M| 오류 ${w} ${name}: ${p.a.slice(0, 90)} | 문장 ${p.n}`); }
    if (p.a.includes('"tasks":[{')) add(`${w} 업무가 있음`);
    if (userId === ME && !name.includes('임의') && !p.a.startsWith('ERR')) console.log(`M| ${w} ${name}: 업무 ${JSON.parse(p.a).tasks.length}`);
  }
  console.log(`M| ${JSON.stringify(c)}`);
}, 120_000);
