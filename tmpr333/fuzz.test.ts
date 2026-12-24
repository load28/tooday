import { expect, it } from 'bun:test';
import { appendFileSync } from 'node:fs';
import { InMemoryProjectStore, InMemorySyncCounter, InMemoryTaskStore, InMemoryTaskSyncReader, InMemoryTombstonePruner } from '#bff/modules/task/adapters/memory';
import { SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import type { TaskStore, TaskSyncReader, TombstonePruner } from '#bff/modules/task/ports';
import { testDatabase } from '#bff/platform/db/testing';
import { DomainError } from '#bff/platform/errors';

const out = (x: string) => { console.log(`## ${x}`); appendFileSync('/tmp/r333.txt', `## ${x}\n`); };
const ISO = '2026-07-04';
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
interface World { tasks: TaskStore; sync: TaskSyncReader; pruner: TombstonePruner }
type Op = { kind: 'create' | 'update' | 'remove' | 'prune'; user: string; id: string; n: number };
const run = async (w: World, op: Op): Promise<string> => {
  try {
    if (op.kind === 'create') { const t = await w.tasks.create({ userId: op.user, id: op.id, title: `t${op.n}`, projectId: null, date: ISO, startAt: '09:00', durationMin: 30 }); return `ok ${t.title} v${t.version}`; }
    if (op.kind === 'update') { const t = await w.tasks.update({ userId: op.user, id: op.id, patch: op.n % 2 ? { title: `u${op.n}` } : { status: 'done' } }); return `ok ${t.title} ${t.status} v${t.version}`; }
    if (op.kind === 'remove') { await w.tasks.remove({ userId: op.user, id: op.id }); return 'ok'; }
    const p = await w.pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 }); return `pruned ${p.tasks}`;
  } catch (e) { return e instanceof DomainError ? e.code : `!!${String(e)}`; }
};
const state = async (w: World, users: string[]) => JSON.stringify(await Promise.all(users.map(async (userId) => ({
  live: (await w.tasks.listRange({ userId, from: '2026-01-01', to: '2026-12-31' })).map((t) => [t.id, t.title, t.status, t.version]).sort(),
  changes: (await w.tasks.changesSince({ userId, cursor: 0, upTo: 1e6 })).map((c) => [c.id, c.syncSeq, c.version, c.deleted]).sort(),
  cursor: await w.tasks.syncCursor(userId),
}))));

async function worlds() {
  const db = await testDatabase(); const counter = new InMemorySyncCounter(); const mt = new InMemoryTaskStore(counter); const mp = new InMemoryProjectStore(counter);
  const mem: World = { tasks: mt, sync: new InMemoryTaskSyncReader(mt, mp), pruner: new InMemoryTombstonePruner(mt, mp) };
  const sql: World = { tasks: new SqlTaskStore(db, 1000), sync: new SqlTaskSyncReader(db), pruner: new SqlTombstonePruner(db) };
  const seed = async (id: string) => { await db.insertInto('users').values({ id, email: `${id}@tooday.app`, name: 'x', password_hash: 'x' }).execute(); };
  return { db, mem, sql, seed };
}
const KINDS = ['create', 'update', 'remove', 'remove', 'remove', 'prune'] as const;

it('순서대로: 메모리와 SQL의 답과 상태가 같다', async () => {
  const { mem, sql, seed } = await worlds(); let steps = 0, differ = 0, revived = 0, strange = 0, again = 0; const t0 = Date.now(); let seedNo = 0;
  while (Date.now() - t0 < 25_000) {
    const r = rng(++seedNo); const users = [crypto.randomUUID(), crypto.randomUUID()]; for (const u of users) await seed(u); const ids = [crypto.randomUUID(), crypto.randomUUID()]; const dead = new Set<string>();
    for (let i = 0; i < 24; i++) {
      const kind = KINDS[Math.floor(r() * (r() < 0.8 ? 5 : 6))]!; const op: Op = { kind, user: users[r() < 0.75 ? 0 : 1]!, id: ids[Math.floor(r() * 2)]!, n: i };
      const before = await state(sql, users); const [a, b] = [await run(mem, op), await run(sql, op)]; steps++;
      const [sa, sb] = [await state(mem, users), await state(sql, users)];
      if (a !== b || sa !== sb) { if (differ++ < 3) out(`다름 seed ${seedNo} step ${i} ${JSON.stringify(op)} 메모리 ${a} SQL ${b}`); }
      if (b.startsWith('!!')) strange++;
      if (op.kind === 'remove') { if (b === 'ok' && before === sb) again++; if (b !== 'ok' && before !== sb) out(`실패한 삭제가 바꿈 seed ${seedNo}`); if (b === 'ok') dead.add(op.id); }
      if (op.kind === 'prune') dead.clear();
      for (const id of dead) if (JSON.parse(sb).some((u: { live: string[][] }) => u.live.some(([x]) => x === id))) revived++;
    }
  }
  out(`순서대로: 묶음 ${seedNo}, 단계 ${steps}, 메모리와 SQL이 다름 ${differ}, 지운 업무가 살아남 ${revived}, 알 수 없는 오류 ${strange}, 바꾼 것 없이 성공한 삭제 ${again}`);
  expect([differ, revived, strange]).toEqual([0, 0, 0]);
}, 60_000);

it('함께: 겹친 SQL 쓰기에서 되살아나지 않고 순번은 바뀐 만큼만 는다', async () => {
  const { sql, seed } = await worlds(); let groups = 0, bad = 0, strange = 0; const t0 = Date.now(); let seedNo = 1e6;
  while (Date.now() - t0 < 25_000) {
    const r = rng(++seedNo); const user = crypto.randomUUID(), foe = crypto.randomUUID(); await seed(user); await seed(foe); const id = crypto.randomUUID(); if (r() < 0.8) await run(sql, { kind: 'create', user, id, n: 0 });
    const cursor = await sql.tasks.syncCursor(user); const rows = (await sql.tasks.changesSince({ userId: user, cursor: 0, upTo: 1e6 }));
    const ops: Op[] = [{ kind: 'remove', user, id, n: 0 }, { kind: 'remove', user, id, n: 0 }, ...Array.from({ length: 3 }, (_, i) => ({ kind: (['create', 'update', 'remove'] as const)[Math.floor(r() * 3)]!, user: r() < 0.85 ? user : foe, id, n: i + 1 }))].sort(() => r() - 0.5);
    const got = await Promise.all(ops.map((op) => run(sql, op))); groups++;
    const tried = ops.map((o, i) => `${o.kind}${o.user === foe ? '(남)' : ''}=${got[i]}`);
    if (got.some((x) => x.startsWith('!!'))) { strange++; if (strange < 3) out(tried.join(' ')); }
    const okRemove = ops.some((o, i) => o.kind === 'remove' && o.user === user && got[i] === 'ok');
    const change = (await sql.tasks.changesSince({ userId: user, cursor: 0, upTo: 1e6 }));
    const next = await sql.tasks.syncCursor(user); const updates = ops.filter((o, i) => o.kind === 'update' && o.user === user && got[i]!.startsWith('ok')).length;
    const created = rows.length === 0 && change.length === 1 ? 1 : 0; const removed = change[0]?.deleted ? 1 : 0;
    const wrong = (okRemove && !change[0]?.deleted) || change.length > 1 || next - cursor !== updates + created + removed || (change[0] !== undefined && (change[0].syncSeq !== next || change[0].version !== next)) || (!ops.some((o, i) => o.user === foe && o.kind === 'create' && got[i]!.startsWith('ok')) && ops.some((o, i) => o.user === foe && o.kind !== 'create' && got[i] !== 'TASK_NOT_FOUND'));
    if (wrong) { if (bad++ < 3) out(`틀림 ${tried.join(' ')} | ${JSON.stringify(change)} ${cursor}->${next}`); }
  }
  out(`함께: 다섯씩 ${groups}묶음, 틀림 ${bad}, 알 수 없는 오류 ${strange}`); expect([bad, strange]).toEqual([0, 0]);
}, 60_000);

it('없는 id, 남의 살아 있는 것, 남의 지워진 것이 하는 일', async () => {
  const { db, sql, seed } = await worlds(); const [me, foe] = [crypto.randomUUID(), crypto.randomUUID()]; await seed(me); await seed(foe);
  const live = crypto.randomUUID(), gone = crypto.randomUUID(), mine = crypto.randomUUID(), mineGone = crypto.randomUUID();
  for (const id of [live, gone]) await run(sql, { kind: 'create', user: foe, id, n: 1 }); await run(sql, { kind: 'remove', user: foe, id: gone, n: 1 });
  await run(sql, { kind: 'create', user: me, id: mineGone, n: 1 }); await run(sql, { kind: 'remove', user: me, id: mineGone, n: 1 }); await run(sql, { kind: 'create', user: me, id: mine, n: 1 });
  const seen: string[] = []; const logged = db.withPlugin({ transformQuery: ({ node }) => { seen.push(node.kind); return node; }, transformResult: async ({ result }) => result });
  const spy = new SqlTaskStore(Object.assign(logged, { userWriteTurns: db.userWriteTurns }) as never, 1000);
  const w = { ...sql, tasks: spy }; const cases = { '없는 id': () => crypto.randomUUID(), '남의 살아 있는 것': () => live, '남의 지워진 것': () => gone, '내 이미 지운 것': () => mineGone };
  const times: Record<string, number[]> = {}; const shape: Record<string, string> = {};
  for (let i = 0; i < 800; i++) for (const [name, id] of Object.entries(cases).sort(() => Math.random() - 0.5)) { seen.length = 0; const t = performance.now(); const got = await run(w, { kind: 'remove', user: me, id: id(), n: 0 }); (times[name] ??= []).push(performance.now() - t); shape[name] = `${got} ${seen.join(',')}`; }
  for (const name of Object.keys(cases)) { const s = times[name]!.sort((a, b) => a - b); out(`${name}: ${shape[name]} | 가운데 ${s[400]!.toFixed(3)}ms, 90% ${s[720]!.toFixed(3)}ms`); }
  out(`순번 나 ${await sql.tasks.syncCursor(me)}(3이어야), 남 ${await sql.tasks.syncCursor(foe)}(3이어야)`);
}, 60_000);
