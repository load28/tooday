// @ts-nocheck
import { expect, it } from 'bun:test';
import { sql } from 'kysely';
import * as NM from '#bff/modules/task/adapters/memory';
import * as NS from '#bff/modules/task/adapters/sql';
import { ownerDatabase, testDatabase } from '#bff/platform/db/testing';
import * as OM from '../../tmp-old/src/modules/task/adapters/memory';
import * as OS from '../../tmp-old/src/modules/task/adapters/sql';

const USERS = ['a', 'b', 'c'].map((x) => `00000000-0000-7000-8000-00000000000${x}`);
const Q = { t: 10_000, p: 200 };
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function mem(M) {
  const counter = new M.InMemorySyncCounter();
  const tasks = new M.InMemoryTaskStore(counter, Q.t);
  const projects = new M.InMemoryProjectStore(counter, Q.p);
  return { counter, tasks, projects, sync: new M.InMemoryTaskSyncReader(tasks, projects), pruner: new M.InMemoryTombstonePruner(tasks, projects) };
}
const pg = (S, db) => ({ tasks: new S.SqlTaskStore(db, Q.t), projects: new S.SqlProjectStore(db, Q.p), sync: new S.SqlTaskSyncReader(db), pruner: new S.SqlTombstonePruner(db) });
const settle = async (p) => { try { return { ok: await p() }; } catch (e) { return { err: e.code ?? String(e) }; } };
const byKey = (l) => [...l].sort((x, y) => x.date.localeCompare(y.date) || x.startAt.localeCompare(y.startAt) || x.id.localeCompare(y.id));
const byId = (l) => [...l].sort((x, y) => (x.projectId ?? '').localeCompare(y.projectId ?? ''));
const inOrder = (l) => l.every((x, i) => i === 0 || `${l[i - 1].date} ${l[i - 1].startAt}` <= `${x.date} ${x.startAt}`);
const DATES = Array.from({ length: 9 }, (_, i) => `2026-07-0${i + 1}`);
const stat = { runs: 0, steps: 0, changes: 0, paged: 0, hasMore: 0, expired: 0, tomb: 0, projTomb: 0, prunes: 0, pruned: 0, chains: 0, reads: 0 };
const N = Number(process.env.RV_N ?? 60);

it('main and PR give the same reads, and only own rows', async () => {
  for (let seed = 1; seed <= N; seed += 1) {
    const r = rng(seed * 7919); const int = (n) => Math.floor(r() * n); const pick = (l) => l[int(l.length)];
    const db = await testDatabase(); const owner = await ownerDatabase();
    for (const id of USERS) await db.insertInto('users').values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' }).execute();
    const all = { mn: mem(NM), mo: mem(OM), sn: pg(NS, db), so: pg(OS, db) };
    const ownerOf = new Map(); const taskIds = []; const projIds = [];
    const uuid = () => `${int(2 ** 32).toString(16).padStart(8, '0')}-0000-4000-8000-${(seed * 100000 + ownerOf.size).toString(16).padStart(12, '0')}`;
    const write = async (f) => {
      const s = r() < 0.5 ? all.sn : all.so;
      const res = [await settle(() => f(all.mn)), await settle(() => f(all.mo)), await settle(() => f(s))];
      expect(res[1]).toEqual(res[0]); expect(res[2]).toEqual(res[0]); return res[0];
    };
    const same = async (f, norm = (x) => x) => {
      stat.reads += 1;
      const [mn, mo, sn, so] = await Promise.all([settle(() => f(all.mn, 'n')), settle(() => f(all.mo, 'o')), settle(() => f(all.sn, 'n')), settle(() => f(all.so, 'o'))]);
      expect(mn).toEqual(mo); expect(norm(sn)).toEqual(norm(so)); expect(norm(sn)).toEqual(norm(mn)); return mn;
    };
    const check = async () => {
      for (const userId of USERS) {
        const own = (x) => ownerOf.get(x.id) === userId;
        const cur = (await all.so.tasks.syncCursor(userId));
        for (const cursor of new Set([0, int(cur + 1), int(cur + 1), Math.max(0, cur - 1), cur, cur + 2])) {
          for (const limit of [undefined, 1, 1 + int(5), 1000]) {
            const got = await same((s) => s.sync.changes({ userId, cursor, limit }));
            stat.changes += 1; if (limit) stat.paged += 1;
            if (got.err) { expect(got.err).toBe('SYNC_CURSOR_EXPIRED'); stat.expired += 1; continue; }
            if (got.ok.hasMore) stat.hasMore += 1;
            expect([...got.ok.tasks, ...got.ok.projects].every(own)).toBe(true);
            stat.tomb += got.ok.tasks.filter((t) => t.deleted).length; stat.projTomb += got.ok.projects.filter((t) => t.deleted).length;
          }
        }
        const nr = (x) => (x.ok ? { ok: { ...x.ok, tasks: byKey(x.ok.tasks) } } : x);
        const i = int(9); const j = i + int(9 - i); const range = { from: DATES[i], to: DATES[j] };
        for (const scope of [{ kind: 'range', ...range }, { kind: 'projects' }, { kind: 'project', projectId: pick(projIds) ?? USERS[0] }, { kind: 'task', id: pick(taskIds) ?? USERS[0] }]) {
          const g = await same((s) => s.sync.snapshot({ userId, scope }), nr);
          expect([...g.ok.tasks, ...g.ok.projects].every(own)).toBe(true); expect(g.ok.cursor).toBe(cur);
        }
        await same((s) => s.sync.range({ userId, ...range }), nr);
        const ins = await same((s, v) => (v === 'o' ? s.tasks.listForInsights({ userId, ...range }) : s.tasks.listRange({ userId, ...range })), (x) => ({ ok: byKey(x.ok), sorted: inOrder(x.ok) }));
        expect(ins.ok.every(own)).toBe(true);
        await same((s) => s.tasks.listOverdue({ userId, before: range.to, limit: 3 }));
        await same((s) => s.tasks.countsByProject(userId), (x) => ({ ok: byId(x.ok) }));
        const rep = new Map(); let cursor = 0; const limit = 1 + int(4);
        for (;;) {
          const p = (await same((s) => s.sync.changes({ userId, cursor, limit }))).ok; stat.chains += 1;
          for (const t of p.tasks) t.deleted ? rep.delete(t.id) : rep.set(t.id, t);
          expect(p.cursor >= cursor).toBe(true); cursor = p.cursor; if (!p.hasMore) break;
        }
        const live = await all.sn.tasks.listRange({ userId, from: '2026-01-01', to: '2026-12-31' });
        expect(byKey([...rep.values()].map(({ syncSeq: _s, deleted: _d, ...t }) => t))).toEqual(byKey(live)); expect(cursor).toBe(cur);
      }
    };
    for (let step = 0; step < 36; step += 1) {
      stat.steps += 1; const userId = pick(USERS); const k = r();
      if (k < 0.34) { const id = r() < 0.1 && taskIds.length ? pick(taskIds) : uuid(); const pid = r() < 0.5 && projIds.length ? pick(projIds) : null;
        const input = { userId, id, title: `t${step}`, projectId: pid, date: pick(DATES), startAt: pick(['08:00', '09:00', '13:30']), durationMin: 30 };
        const g = await write((s) => s.tasks.create(input)); if (g.ok) { ownerOf.set(id, userId); taskIds.push(id); }
      } else if (k < 0.55 && taskIds.length) { const id = pick(taskIds); const patch = pick([{ title: `u${step}` }, { status: pick(['todo', 'doing', 'done']) }, { date: pick(DATES), startAt: '07:00' }]); await write((s) => s.tasks.update({ userId: userId, id, patch }));
      } else if (k < 0.76 && taskIds.length) { const id = pick(taskIds); await write((s) => s.tasks.remove({ userId: ownerOf.get(id), id }));
      } else if (k < 0.88) { const id = uuid(); const g = await write((s) => s.projects.create({ userId, id, name: `p${step}`, color: 'blue' })); if (g.ok) { ownerOf.set(id, userId); projIds.push(id); }
      } else if (k < 0.94 && projIds.length) { const id = pick(projIds); const u = ownerOf.get(id);
        const { rows } = await sql`select deleted_at from projects where id=${id}`.execute(owner);
        if (rows[0] && !rows[0].deleted_at) {
          const { rows: [c] } = await sql`update sync_counters set seq = seq + 1 where user_id=${u} returning seq`.execute(owner);
          await sql`update projects set deleted_at=now(), sync_seq=${c.seq} where id=${id}`.execute(owner);
          for (const m of [all.mn, all.mo]) { const rec = m.projects.byId.get(id); rec.deleted = true; rec.deletedAt = Date.now(); rec.syncSeq = m.counter.next(u); expect(rec.syncSeq).toBe(c.seq); }
        }
      } else { stat.prunes += 1; const g = await write((s) => s.pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 1000 })); stat.pruned += g.ok.tasks + g.ok.projects; const left = new Set((await sql`select id from projects`.execute(owner)).rows.map((x) => x.id)); projIds.splice(0, projIds.length, ...projIds.filter((id) => left.has(id))); }
      if (step % 4 === 3) await check();
    }
    stat.runs += 1;
  }
  console.log('## FUZZ', JSON.stringify(stat));
}, 900_000);
