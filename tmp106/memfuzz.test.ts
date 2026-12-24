// @ts-nocheck
import { expect, it } from 'bun:test';
import * as Old from '#bff/modules/task/adapters/old-memory';
import * as New from '#bff/modules/task/adapters/memory';
const U = ['u1', 'u2']; const D = ['2026-07-01', '2026-07-02', '2026-07-03'];
const make = () => {
  const c = new Old.InMemorySyncCounter(); const ot = new Old.InMemoryTaskStore(c, 3), op = new Old.InMemoryProjectStore(c, 2);
  const db = new New.InMemoryTaskDatabase(); const nt = new New.InMemoryTaskStore(db, 3), np = new New.InMemoryProjectStore(db, 2);
  return [{ tasks: ot, projects: op, sync: new Old.InMemoryTaskSyncReader(ot, op), pruner: new Old.InMemoryTombstonePruner(ot, op), killProject: (id) => { const r = op.byId.get(id); if (r) { r.deleted = true; r.deletedAt = Date.now(); r.syncSeq = c.next(r.userId); } } },
    { tasks: nt, projects: np, sync: new New.InMemoryTaskSyncReader(db), pruner: new New.InMemoryTombstonePruner(db), killProject: (id) => { const r = db.projects.get(id); if (r) { r.deletedAt = Date.now(); r.syncSeq = db.issueSyncSeq(r.userId); } } }];
};
const ran = async (f) => { try { return JSON.stringify(await f()); } catch (e) { return `!${e.code ?? e}`; } };
let clock = 1_000_000; Date.now = () => clock;
const reads = (pick) => (s) => Promise.all(U.flatMap((userId) => [
  ran(() => s.sync.snapshot({ userId, scope: { kind: 'range', from: D[0], to: D[1] } })), ran(() => s.sync.snapshot({ userId, scope: { kind: 'project', projectId: 'p1' } })), ran(() => s.sync.snapshot({ userId, scope: { kind: 'task', id: pick.t } })), ran(() => s.sync.snapshot({ userId, scope: { kind: 'projects' } })), ran(() => s.sync.range({ userId, from: D[1], to: D[2] })),
  ...[0, 1, 2, 4, 7].flatMap((cursor) => [undefined, 1, 2].map((limit) => ran(() => s.sync.changes({ userId, cursor, limit })))),
  ran(() => s.tasks.countsByProject(userId)), ran(() => s.tasks.listOverdue({ userId, before: D[2], limit: 2 })), ran(() => s.tasks.findById({ userId, id: pick.t })), ran(() => s.projects.findById({ userId, id: 'p1' })), ran(() => s.projects.listByUser(userId))]));
const TASK = (userId, id, i) => ({ userId, id, title: `t${i}`, projectId: [null, 'p1', 'p2'][i % 3], date: D[i % 3], startAt: `0${i % 5}:00`, durationMin: 30 });
const OPS = [
  (s, r) => s.tasks.create(TASK(U[r % 2], `k${r % 5}`, r >> 3)), (s, r) => s.tasks.update({ userId: U[r % 2], id: `k${r % 5}`, patch: [{ status: 'done' }, { title: 'z' }, { projectId: 'p2', date: D[2] }, { projectId: null }, {}][(r >> 3) % 5] }), (s, r) => s.tasks.remove({ userId: U[r % 2], id: `k${r % 5}` }),
  (s, r) => s.projects.create({ userId: U[r % 2], id: `p${r % 3}`, name: `n${r}`, color: 'blue' }), async (s, r) => s.killProject(`p${r % 3}`), (s, r) => s.pruner.pruneTombstones({ deletedBefore: new Date(clock - (r % 4)), limit: 1 + (r % 3) }),
];
async function run(steps) { const [a, b] = make(); for (const [o, r] of steps) { clock += 1; const x = await ran(() => OPS[o](a, r)), y = await ran(() => OPS[o](b, r)); if (x !== y) return `${JSON.stringify(steps)} op ${x} ${y}`; } const pick = { t: `k${steps.at(-1)[1] % 5}` }; const [x, y] = await Promise.all([reads(pick)(a), reads(pick)(b)]); if (JSON.stringify(x) !== JSON.stringify(y)) return `${JSON.stringify(steps)} read`; return ''; }
it('fuzz', async () => {
  let n = 0, bad = 0, first = ''; const S = []; for (const o of OPS.keys()) for (const r of [0, 1, 10]) S.push([o, r]);
  for (const a of S) for (const b of S) for (const c of S) for (const d of [S[0], S[4], S[7], S[12], S[15]]) { n++; const e = await run([a, b, c, d]); if (e) { bad++; first ||= e; } }
  console.log(`## 짧은 전수 ${n}개, 다름 ${bad} ${first}`); let seed = 7; const rnd = (k) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % k; };
  const t0 = performance.now(); let m = 0; bad = 0; const errs = {}; while (performance.now() - t0 < 40_000) { m++; const e = await run(Array.from({ length: 5 + rnd(30) }, () => [rnd(OPS.length), rnd(200)])); if (e) { bad++; first ||= e; } }
  console.log(`## 긴 무작위 ${m}개, 다름 ${bad} ${first}`); expect(bad).toBe(0);
}, 120_000);
