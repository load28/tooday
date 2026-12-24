import { appendFileSync } from 'node:fs';
import type { Project, Task, TaskChange, TaskScope } from '@tooday/shared';
import { it } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import * as newPorts from '@/entities/task/ports';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import * as newCache from '@/entities/task/server-cache';
import * as oldPorts from '@/entities/task-main/ports';
import * as oldCache from '@/entities/task-main/server-cache';

const NEW = { ...newPorts, ...newCache };
const OLD = { ...oldPorts, ...oldCache } as unknown as typeof NEW;
const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/out.txt', `${line}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const p2 = { kind: 'project', projectId: 'p2' } as const satisfies TaskScope;
const base: Task = { id: 't1', projectId: 'p1', title: 'a', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const far: Task = { ...base, id: 't2', projectId: 'p2', date: '2026-10-01' };
const drain = async () => { for (let i = 0; i < 6; i++) await new Promise((ok) => setImmediate(ok)); };
type Cache = ReturnType<typeof NEW.createTaskServerCache>;
interface World {
  mod: typeof NEW; data: Cache; auto: boolean; log: string[]; cursor: number;
  rows: Map<string, TaskChange>; projects: Map<string, Project & { syncSeq: number; deleted: boolean }>;
  held: { name: string; go(): void }[]; expire: boolean; fail: boolean; views: (() => void)[];
  follow(name: string, p: Promise<unknown>): void;
}
const put = (w: World, id: string, patch: Partial<Task>, deleted = false) => {
  const row = w.rows.get(id) ?? { ...base, id, version: 0, syncSeq: 0, deleted: false };
  const next = { ...row, ...patch, version: row.version + 1, syncSeq: ++w.cursor, deleted };
  w.rows.set(id, next);
  const { syncSeq: _s, deleted: _d, ...value } = next;
  return value;
};
async function world(mod: typeof NEW): Promise<World> {
  const w = { mod, auto: true, log: [], cursor: 5, rows: new Map(), projects: new Map(), held: [], expire: false, fail: false, views: [] } as unknown as World;
  w.rows.set('t1', { ...base, syncSeq: 1, deleted: false });
  w.rows.set('t2', { ...far, syncSeq: 2, deleted: false });
  for (const id of ['p1', 'p2']) w.projects.set(id, { id, name: id, color: 'blue', syncSeq: 3, deleted: false });
  function call<T>(name: string, value: () => T): Promise<T> {
    w.log.push(`ask ${name}`);
    const settle = (ok: (v: T) => void, no: (e: unknown) => void, f: () => T) => { try { ok(f()); } catch (e) { no(e); } };
    let v: { ok: true; v: T } | { ok: false; e: unknown };
    try { v = { ok: true, v: structuredClone(value()) }; } catch (e) { v = { ok: false, e }; }
    const read = () => { if (v.ok) return v.v; throw v.e; };
    if (w.auto) return new Promise((ok, no) => settle(ok, no, read));
    return new Promise((ok, no) => w.held.push({ name, go: () => settle(ok, no, read) }));
  }
  const strip = ({ syncSeq: _s, deleted: _d, ...row }: TaskChange) => row;
  const transport: newPorts.TaskTransport = {
    snapshot: (scope) => call(`snap ${scopeKey(scope)}`, () => ({ tasks: [...w.rows.values()].filter((r) => !r.deleted && matchesScope(r, scope)).map(strip), projects: [...w.projects.values()].filter((p) => !p.deleted).map(({ syncSeq: _s, deleted: _d, ...p }) => p), cursor: w.cursor })),
    changes: ({ cursor }) => call(`delta ${cursor}`, () => {
      if (w.expire) { w.expire = false; throw new mod.SyncCursorExpiredError(); }
      return { tasks: [...w.rows.values()].filter((r) => r.syncSeq > cursor), projects: [...w.projects.values()].filter((p) => p.syncSeq > cursor), cursor: w.cursor, hasMore: false };
    }),
    update: ({ id, patch }) => call(`save ${id}`, () => { if (w.fail) throw new Error('503'); return { task: put(w, id, patch) }; }),
    create: (input) => call(`create ${input.id}`, () => { if (w.fail) throw new Error('503'); return { task: put(w, input.id, { ...input }) }; }),
    remove: (id) => call(`remove ${id}`, () => { put(w, id, {}, true); return { id }; }),
    createProject: (input) => call(`create-project ${input.id}`, () => { const p = { id: input.id, name: input.name, color: input.color } as Project; w.projects.set(p.id, { ...p, syncSeq: ++w.cursor, deleted: false }); return { project: p, syncSeq: w.cursor }; }),
    subscribe: () => { w.log.push('subscribe'); return () => w.log.push('unsubscribe'); },
    summaries: () => call('summaries', () => ({ projects: [] })),
    insights: () => call('insights', () => EMPTY_INSIGHTS),
  };
  w.follow = (name, p) => { p.then(() => w.log.push(`done ${name}`), (e) => w.log.push(`failed ${name} ${String(e)}`)); };
  w.data = mod.createTaskServerCache('u1', transport, { gcTime: 60_000 });
  await w.data.preload(week);
  await w.data.preloadSummaries();
  const watch = (name: string, c: { subscribeChanges(cb: (x: readonly unknown[]) => void): { unsubscribe(): void } }) => {
    const s = c.subscribeChanges((xs) => w.log.push(`change ${name} ${JSON.stringify(xs.map((x) => { const y = x as { type: string; key: unknown; value: unknown }; return [y.type, y.key, y.value]; }))}`));
    w.views.push(() => s.unsubscribe());
  };
  watch('week', w.data.taskView(week));
  watch('projects', w.data.projectView());
  await drain();
  w.log.length = 0;
  w.auto = false;
  return w;
}
const release = (w: World, prefix: string) => { const i = w.held.findIndex((h) => h.name.startsWith(prefix)); if (i < 0) return; w.held.splice(i, 1)[0]?.go(); };
const input = { title: 'n', projectId: null, startAt: '10:00', durationMin: 30 };
const ACTS: Record<string, { id: string; start(w: World): Promise<unknown>; answer: string }> = {
  rename: { id: 't1', start: (w) => w.data.commands.renameTask({ taskId: 't1', title: 'b' }), answer: 'save t1' },
  known: { id: 't2', start: (w) => w.data.commands.moveTaskToDate({ taskId: 't2', date: '2026-09-17', task: far }), answer: 'save t2' },
  knownOut: { id: 't2', start: (w) => w.data.commands.setTaskStatus({ taskId: 't2', status: 'done', task: far }), answer: 'save t2' },
  createIn: { id: 't3', start: (w) => w.data.commands.createTask({ id: 't3', ...input, date: '2026-09-18' }), answer: 'create t3' },
  createOut: { id: 't3', start: (w) => w.data.commands.createTask({ id: 't3', ...input, date: '2026-12-18' }), answer: 'create t3' },
  project: { id: 't1', start: (w) => w.data.commands.createProject({ id: 'q1', name: 'q1', color: 'mint' }), answer: 'create-project q1' },
  remove: { id: 't1', start: (w) => w.data.commands.deleteTask({ taskId: 't1' }), answer: 'remove t1' },
  failed: { id: 't2', start: (w) => { w.fail = true; return w.data.commands.moveTaskToDate({ taskId: 't2', date: '2026-09-17', task: far }).finally(() => { w.fail = false; }); }, answer: 'save t2' },
};
const EVENTS: Record<string, { ready(w: World, id: string): Promise<void>; fire(w: World): void }> = {
  movedOut: { ready: async (w, id) => { put(w, id, { date: '2026-11-01' }); w.follow('pull', w.data.pull()); await drain(); }, fire: (w) => release(w, 'delta') },
  gone: { ready: async (w, id) => { put(w, id, {}, true); w.follow('pull', w.data.pull()); await drain(); }, fire: (w) => release(w, 'delta') },
  others: { ready: async (w) => { put(w, 't8', { date: '2026-11-02' }); put(w, 't9', { date: '2026-09-15' }); w.projects.set('p2', { id: 'p2', name: 'z', color: 'blue', syncSeq: ++w.cursor, deleted: false }); w.follow('pull', w.data.pull()); await drain(); }, fire: (w) => release(w, 'delta') },
  expired: { ready: async (w, id) => { put(w, id, { date: '2026-11-01' }); w.expire = true; w.follow('pull', w.data.pull()); await drain(); }, fire: (w) => { w.auto = true; release(w, 'delta'); } },
  second: { ready: async (w) => { w.follow('second', w.data.commands.createTask({ id: 't7', ...input, date: '2026-12-01' })); await drain(); }, fire: (w) => release(w, 'create t7') },
  scope: { ready: async (w) => { w.follow('open', w.data.preload(p2)); await drain(); }, fire: (w) => release(w, 'snap') },
  open: { ready: async () => {}, fire: (w) => w.follow('open', w.data.preload(p2)) },
  pull: { ready: async (w) => { put(w, 't2', { date: '2026-11-05' }); }, fire: (w) => w.follow('pull', w.data.pull()) },
  leave: { ready: async () => {}, fire: (w) => { for (const v of w.views) v(); } },
  close: { ready: async () => {}, fire: (w) => { for (const v of w.views) v(); void w.data.taskView(week).cleanup(); void w.data.projectView().cleanup(); void w.data.tasks.cleanup(); void w.data.projects.cleanup(); } },
  dispose: { ready: async () => {}, fire: (w) => w.follow('dispose', w.data.dispose()) },
};
function state(w: World): string {
  const d = w.data;
  return JSON.stringify([[...d.tasks.values()], [...d.projects.values()], d.tasks.status, d.projects.status, d.taskView(week).status, [...d.taskView(week).values()], d.dehydrate(), [...d.reportedVersions.get()], String(d.syncError.get())]);
}
async function run(mod: typeof NEW, act: string, event: string, eventFirst: boolean, k: number) {
  const w = await world(mod);
  const a = ACTS[act]!;
  const e = EVENTS[event]!;
  w.follow('act', a.start(w));
  await drain();
  await e.ready(w, a.id);
  w.auto = true;
  const first = eventFirst ? () => e.fire(w) : () => release(w, a.answer);
  const second = eventFirst ? () => release(w, a.answer) : () => e.fire(w);
  first();
  for (let i = 0; i < k; i++) await null;
  second();
  await drain();
  for (const h of w.held.splice(0)) h.go();
  await drain();
  w.log.push(`state ${state(w)}`);
  if (event !== 'dispose') { await w.data.pull().catch(() => {}); await drain(); w.log.push(`state ${state(w)}`); }
  await w.data.dispose();
  await drain();
  w.log.push(`state ${state(w)}`);
  return w.log;
}
const outcome = (l: string) => /^(done|failed) /.test(l);
it('사이사이', async () => {
  const rejected: string[] = [];
  process.on('unhandledRejection', (e) => rejected.push(String(e)));
  const max = Number(process.env.K ?? 60);
  let n = 0; let same = 0; let place = 0; let order = 0; let end = 0;
  const shown: string[] = [];
  const kinds: Record<string, number> = {};
  for (const act of (process.env.ACTS ?? Object.keys(ACTS).join()).split(','))
    for (const event of Object.keys(EVENTS))
      for (const eventFirst of [false, true])
        for (let k = 0; k <= max; k++) {
          n += 1;
          rejected.length = 0;
          const a = await run(OLD, act, event, eventFirst, k);
          a.push(...rejected.map((x) => `rejected ${x}`));
          rejected.length = 0;
          let b: string[];
          try { b = await run(NEW, act, event, eventFirst, k); } catch (e) { b = [`THROW ${String(e)}`]; }
          b.push(...rejected.map((x) => `rejected ${x}`));
          if (a.join('\n') === b.join('\n')) { same += 1; continue; }
          const rest = (l: string[]) => l.filter((x) => !outcome(x)).join('\n');
          const ends = (l: string[]) => l.filter(outcome).sort().join('\n');
          const states = (l: string[]) => l.filter((x) => x.startsWith('state') || x.startsWith('rejected') || x.startsWith('THROW')).join('\n');
          if (rest(a) === rest(b) && ends(a) === ends(b)) { place += 1; continue; }
          const kind = `${act}/${event}/${eventFirst ? 'event' : 'answer'}-first`;
          if (states(a) === states(b) && ends(a) === ends(b)) { order += 1; kinds[`order ${kind}`] = (kinds[`order ${kind}`] ?? 0) + 1; }
          else { end += 1; kinds[`END ${kind}`] = (kinds[`END ${kind}`] ?? 0) + 1; }
          if (shown.length < 4 && !process.env.QUIET) shown.push(`${kind} k=${k}\n   OLD ${a.map((x) => x.slice(0, 150)).join('\n       ')}\n   NEW ${b.map((x) => x.slice(0, 150)).join('\n       ')}`);
        }
  out(`INTER n=${n} same=${same} outcome-place=${place} order=${order} END=${end} ${JSON.stringify(kinds)}`);
  for (const s of shown) out(`  ${s}`);
}, 1_500_000);
