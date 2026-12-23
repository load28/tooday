import { appendFileSync } from 'node:fs';
import type { Task, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import {
  InMemoryProjectStore,
  InMemorySyncCounter,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
  InMemoryTombstonePruner,
} from '../../../../bff/src/modules/task/adapters/memory';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import { createTaskServerCache, type TaskHydration } from '@/entities/task/server-cache';

const hr = process.hrtime.bigint.bind(process.hrtime);
const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/rv.txt', `${line}\n`);
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
type View = Exclude<TaskScope, { kind: 'projects' }>;
const IN = '2026-09-16';
const NEXT = '2026-09-23';
const FAR = '2026-12-01';
const DATES = [IN, IN, NEXT, FAR];
const PIDS = ['p1', 'p1', 'p2', null];
const VIEWS: View[] = [
  { kind: 'range', from: '2026-09-14', to: '2026-09-20' },
  { kind: 'range', from: '2026-09-16', to: '2026-09-27' },
  { kind: 'project', projectId: 'p1' },
  { kind: 'project', projectId: 'p2' },
  { kind: 'task', id: 't1' },
];
const U = 'u1';
interface Req { kind: 'read' | 'save'; name: string; sentAt: number; work: () => Promise<unknown>; done?: Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>; settle(v: unknown): void; fail(e: unknown): void }

function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 서버는 BFF의 메모리 저장소 그대로다. 요청마다 "서버가 처리한 때"와 "답이 온 때"를 따로, 아무 순서로나 정한다. */
async function world(page: number) {
  const counter = new InMemorySyncCounter();
  const projects = new InMemoryProjectStore(counter);
  const tasks = new InMemoryTaskStore(counter);
  const reader = new InMemoryTaskSyncReader(tasks, projects);
  const pruner = new InMemoryTombstonePruner(tasks, projects);
  const history = new Map<string, { task: Task; dead: boolean }[]>();
  const diedAt = new Map<string, number>();
  const note = (task: Task, dead = false) => history.set(task.id, [...(history.get(task.id) ?? []), { task: structuredClone(task), dead }]);
  const s = { auto: false, down: false, clock: 0, reads: 0, resyncs: 0 };
  let signal: (() => void) | undefined;
  let owed = false;
  const reqs: Req[] = [];
  const wrote = () => { owed = true; if (s.auto || process.env.QUIET) deliver(); };
  function deliver() { if (!owed) return false; owed = false; setTimeout(() => signal?.(), 0); return true; }
  const server = {
    create: async (input: { id: string; title: string; projectId: string | null; date: string }) => { const last = history.get(input.id)?.at(-1); const had = !!last && !last.dead; const t = await tasks.create({ userId: U, startAt: '09:00', durationMin: 30, ...input }); if (!had) { note(t); wrote(); } return t; },
    update: async (id: string, patch: object) => { const t = await tasks.update({ userId: U, id, patch }); note(t); wrote(); return t; },
    remove: async (id: string) => { const last = history.get(id)?.at(-1)?.task as Task; await tasks.remove({ userId: U, id }); note({ ...last, version: last.version + 1 }, true); diedAt.set(id, s.clock); wrote(); },
    prune: async (ids: readonly string[]) => { for (const id of ids) tasks.backdateDeletion(id, 0); await pruner.pruneTombstones({ deletedBefore: new Date(1), limit: 100 }); },
    pruned: new Set<string>(),
  };
  const now = (id: string) => history.get(id)?.at(-1);
  const live = () => [...history.values()].map((h) => h.at(-1)).filter((x) => x && !x.dead).map((x) => (x as { task: Task }).task);
  function call<T>(kind: Req['kind'], name: string, work: () => Promise<T>, sig: AbortSignal): Promise<T> {
    if (kind === 'read') s.reads += 1;
    if (s.auto) return s.down ? Promise.reject(new Error('503')) : Promise.resolve().then(work).then((v) => structuredClone(v));
    return new Promise<T>((ok, no) => {
      const req: Req = { kind, name, sentAt: s.clock, work, settle: ok as (v: unknown) => void, fail: no };
      reqs.push(req);
      sig.addEventListener('abort', () => { const i = reqs.indexOf(req); if (i >= 0) reqs.splice(i, 1); no(sig.reason); }, { once: true });
    });
  }
  const transport: TaskTransport = {
    snapshot: (scope, sig) => call('read', `snap ${scopeKey(scope)}`, () => reader.snapshot({ userId: U, scope }), sig),
    changes: ({ cursor, limit }, sig) => call('read', `delta ${cursor}`, async () => {
      try { return await reader.changes({ userId: U, cursor, limit: Math.min(limit ?? page, page) }); } catch (error) { if ((error as { code?: string }).code === 'SYNC_CURSOR_EXPIRED' || String(error).includes('SYNC_CURSOR_EXPIRED')) { s.resyncs += 1; throw new SyncCursorExpiredError(); } throw error; }
    }, sig),
    update: ({ id, patch }, sig) => call('save', `update ${id} ${JSON.stringify(patch)}`, async () => ({ task: await server.update(id, patch) }), sig),
    create: (input, sig) => call('save', `create ${input.id}`, async () => ({ task: await server.create(input) }), sig),
    remove: (id, sig) => call('save', `remove ${id}`, async () => { await server.remove(id); return { id }; }, sig),
    createProject: (input, sig) => call('save', `project ${input.id}`, async () => { const made = await projects.create({ userId: U, ...input }); wrote(); return made; }, sig),
    subscribe: (cb) => { signal = cb; return () => { signal = undefined; }; },
    summaries: async () => ({ projects: [] }),
    insights: async () => EMPTY_INSIGHTS,
  };
  const serve = (r: Req) => { r.done ??= r.work().then((value) => ({ ok: true as const, value: structuredClone(value) }), (error: unknown) => ({ ok: false as const, error })); };
  const drop = (r: Req) => reqs.splice(reqs.indexOf(r), 1);
  const answer = (r: Req) => { drop(r); void r.done?.then((d) => (d.ok ? r.settle(d.value) : r.fail(d.error))); };
  await projects.create({ userId: U, id: 'p1', name: 'A', color: 'blue' });
  await projects.create({ userId: U, id: 'p2', name: 'B', color: 'mint' });
  return { s, server, projects, history, diedAt, now, live, reqs, serve, answer, drop, deliver, transport, wake: () => signal?.() };
}

async function walk(seed: number, trace = false) {
  vi.setSystemTime(1_790_000_000_000);
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  vi.spyOn(Math, 'random').mockImplementation(rng(seed ^ 0x5bd1e995));
  const w = await world(pick([1, 2, 200]));
  const log = (...xs: unknown[]) => { if (trace) out(`  ${w.s.clock} ${xs.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`); };
  for (let i = 1; i <= 4; i++) await w.server.create({ id: `t${i}`, title: 'x', projectId: pick(PIDS), date: pick(DATES) });
  w.s.auto = true;
  const ssr = r() < 0.35;
  let initial: TaskHydration | undefined;
  const early: string[] = [];
  if (ssr) {
    w.s.auto = false;
    const drawn = createTaskServerCache(U, w.transport, { realtime: false });
    const seqs: number[] = [];
    let drawnDone = false;
    const views = r() < 0.4 ? [VIEWS[0] as View, pick(VIEWS)] : [VIEWS[0] as View];
    void Promise.all(views.map((v) => drawn.preload(v))).then(() => { drawnDone = true; }, () => {});
    for (let i = 0; i < 60 && !drawnDone; i++) {
      await tick();
      const q = pick(w.reqs);
      if (q) { if (q.name.startsWith('delta')) early.push('ssr-delta'); w.serve(q); const d = await q.done; if (d?.ok) seqs.push((d.value as { cursor: number }).cursor); if (r() < 0.5) { const t = pick(w.live()); if (t) r() < 0.3 ? await w.server.remove(t.id) : await w.server.update(t.id, { projectId: pick(PIDS) }); } w.answer(q); }
    }
    await tick(5000);
    if (w.reqs.length) early.push('ssr-delta');
    initial = JSON.parse(JSON.stringify(drawn.dehydrate())) as TaskHydration;
    if (initial.cursor !== Math.min(...seqs)) early.push('ssr-cursor');
    await drawn.dispose();
    w.reqs.splice(0);
    w.s.auto = true;
  }
  const data = createTaskServerCache(U, w.transport, initial ? { initial } : {});
  const mounted = new Map<string, { view: View; leave(): void }>();
  const openedAt = new Map<string, number>();
  const bad = new Set<string>();
  for (const kind of early) bad.add(kind);
  const flag = (kind: string, ...why: unknown[]) => { bad.add(kind); log(`!! ${kind}`, ...why); };
  const mount = (v: View) => { const k = scopeKey(v); if (mounted.has(k)) return; const sub = data.taskView(v).subscribeChanges(() => {}); mounted.set(k, { view: v, leave: () => sub.unsubscribe() }); };
  const open = async (v: View) => { openedAt.set(scopeKey(v), Date.now()); try { await data.preload(v); mount(v); return true; } catch { return false; } };
  await open(VIEWS[0] as View);
  await tick();
  w.s.auto = false;
  const busy = new Map<string, number>();
  const running = new Set<Promise<unknown>>();
  const shownBefore = new Map<string, Map<string, number>>();
  const justSaved = new Map<string, number>();
  const act = (id: string, p: Promise<unknown>) => {
    busy.set(id, (busy.get(id) ?? 0) + 1);
    const q = p.then((task) => { justSaved.set(id, w.s.clock); return task; }, () => {}).finally(() => busy.set(id, (busy.get(id) ?? 1) - 1));
    running.add(q); void q.finally(() => running.delete(q));
  };
  let resyncSeen = 0;
  const midResync = () => w.reqs.some((q) => q.kind === 'read' && q.name === 'snap projects') || resyncSeen !== w.s.resyncs;
  const look = () => {
    const mid = midResync();
    for (const [k, { view }] of mounted) {
      const shown = new Map([...data.taskView(view).values()].map((t) => [t.id, (t as Task).version]));
      const before = shownBefore.get(k) ?? new Map<string, number>();
      for (const [id, version] of before) {
        if (busy.get(id)) continue;
        const later = (w.history.get(id) ?? []).filter((x) => x.task.version >= version);
        const got = shown.get(id);
        if (got === undefined && later.every((x) => !x.dead && matchesScope(x.task, view))) flag(mid ? 'vanishR' : 'vanish', id, k, version);
        if (got !== undefined && got < version) flag(mid ? 'regressR' : 'regress', id, k, version, got);
      }
      const next = new Map<string, number>();
      for (const [id, version] of shown) if (!busy.get(id)) next.set(id, version);
      shownBefore.set(k, next);
    }
    if (!w.reqs.some((q) => q.kind === 'read')) resyncSeen = w.s.resyncs;
  };
  let known = structuredClone(w.live());
  let made = 5;
  const lost: string[] = [];
  const steps = 12 + Math.floor(r() * 24);
  const late = r() < 0.4;
  const patch = () => pick([{ status: 'done' as const }, { date: pick(DATES) }, { projectId: pick(PIDS) }]);
  const quiet = (p: Promise<unknown>) => void p.catch(() => {});
  async function one() {
    const op = r();
    const reads = w.reqs.filter((q) => q.kind === 'read');
    const saves = w.reqs.filter((q) => q.kind === 'save');
    if (op < 0.16) { const q = pick(reads); if (q) { log('SERVE', q.name); w.serve(q); } }
    else if (op < 0.32) { const q = pick(reads.filter((x) => x.done)); if (q) { log('ANSWER', q.name); w.answer(q); } else if (reads[0]) { log('SERVE+ANSWER', reads[0].name); w.serve(reads[0]); w.answer(reads[0]); } }
    else if (op < 0.35) { const q = pick(reads); if (q) { log('FAIL', q.name); w.drop(q); q.fail(new Error('503')); } }
    else if (op < 0.44) { const q = pick(saves.filter((x) => !x.done)); if (q) { log('SERVE', q.name); w.serve(q); } }
    else if (op < 0.50) { const q = pick(saves.filter((x) => x.done)); if (q && !(late && r() < 0.8)) { log('ANSWER', q.name); w.answer(q); } }
    else if (op < 0.52) { const q = pick(saves); if (q) { log('LOST', q.name, !!q.done); w.drop(q); if (q.name.startsWith('create')) lost.push(q.name.slice(7)); q.fail(new Error('503')); } }
    else if (op < 0.58) { const v = pick(VIEWS); log('OPEN', scopeKey(v)); void open(v); }
    else if (op < 0.60) { const k = pick([...mounted.keys()]); if (k && mounted.size > 1) { log('LEAVE', k); mounted.get(k)?.leave(); mounted.delete(k); shownBefore.delete(k); } }
    else if (op < 0.66) { const t = pick([...data.tasks.values()]) as Task | undefined; if (t) { const p = patch(); log('SAVE', t.id, p); act(t.id, 'status' in p ? data.commands.setTaskStatus({ taskId: t.id, status: p.status }) : 'date' in p ? data.commands.moveTaskToDate({ taskId: t.id, date: p.date as string }) : data.commands.moveTaskToProject({ taskId: t.id, projectId: p.projectId as string | null })); } }
    else if (op < 0.72) { const t = pick(known); if (t) { const toIn = r() < 0.6; log('KNOWN', t.id, toIn); act(t.id, toIn ? data.commands.moveTaskToDate({ taskId: t.id, date: IN, task: t }) : data.commands.setTaskStatus({ taskId: t.id, status: 'done', task: t })); } }
    else if (op < 0.75) { const again = r() < 0.3 ? lost.pop() : undefined; const id = again ?? `t${made++}`; log('CREATE', id); act(id, data.commands.createTask({ id, title: 'n', projectId: pick(PIDS), date: pick(DATES), startAt: '10:00', durationMin: 30 })); }
    else if (op < 0.77) { const t = pick([...data.tasks.values()]) as Task | undefined; if (t) { log('DELETE', t.id); act(t.id, data.commands.deleteTask({ taskId: t.id })); } }
    else if (op < 0.85) { const hot = w.live().filter((t) => busy.get(t.id)); const t = pick(hot.length && r() < 0.6 ? hot : w.live()); if (t) { const p = patch(); log('REMOTE', t.id, p); await w.server.update(t.id, p); } }
    else if (op < 0.89) { const hot = w.live().filter((t) => busy.get(t.id)); const t = pick(hot.length && r() < 0.6 ? hot : w.live()); if (t) { log('REMOTE-DEL', t.id); await w.server.remove(t.id); } }
    else if (op < 0.93) { log('SIGNAL'); w.deliver(); if (r() < 0.5) quiet(data.pull()); }
    else if (op < 0.965) {
      const oldest = Math.min(...saves.map((q) => q.sentAt));
      const ids = [...w.history].filter(([id, h]) => h.at(-1)?.dead && !w.server.pruned.has(id) && (w.diedAt.get(id) ?? 0) < oldest).map(([id]) => id);
      if (ids.length) { log('PRUNE', ids); for (const id of ids) w.server.pruned.add(id); await w.server.prune(ids); quiet(data.pull()); }
    }
    else if (op < 0.985) { log('WAIT'); await tick(pick([3000, 30_000])); }
    else if (op < 0.988) { log('GC'); await tick(6 * 60_000); }
    else if (op < 0.992) { const id = `q${made++}`; log('PROJECT', id); if (r() < 0.5) { await w.projects.create({ userId: U, id, name: id, color: 'blue' }); w.wake(); } else act(id, data.commands.createProject({ id, name: id, color: 'blue' })); }
    else known = structuredClone(w.live());
  }
  for (let i = 0; i < steps; i++) {
    w.s.clock += 1;
    const together = r() < 0.3 ? 2 + Math.floor(r() * 2) : 1;
    for (let j = 0; j < together; j++) await one();
    await tick(); await tick();
    look();
  }
  log('-- 끝');
  let turns = 0;
  while (w.reqs.length && turns++ < 400) { w.s.clock += 1; const q = (late ? w.reqs.find((x) => x.kind === 'read') : undefined) ?? pick(w.reqs); log('SERVE+ANSWER', q.name); w.serve(q); w.answer(q); await tick(); look(); }
  if (w.reqs.length) flag('endless', w.reqs.map((q) => q.name));
  w.s.auto = true;
  if (process.env.QUIET) w.deliver(); else w.wake();
  await tick(40_000);
  if (running.size) flag('hang');
  const readsAt = w.s.reads;
  await tick(60_000);
  if (w.s.reads !== readsAt) flag('restless', w.s.reads - readsAt);
  look();
  const compare = (views: Iterable<View>, tag: string) => {
    for (const v of views) {
      const want = new Map(w.live().filter((t) => matchesScope(t, v)).map((t) => [t.id, t]));
      const got = new Map([...data.taskView(v).values()].map((t) => [t.id, t as Task]));
      for (const [id, t] of got) { const h = w.now(id); if (!h || h.dead) flag(`ghost${tag}`, id, scopeKey(v)); else if (JSON.stringify(sorted(want.get(id))) !== JSON.stringify(sorted(t))) flag(`stale${tag}`, id, scopeKey(v), t, want.get(id) ?? 'none'); }
      for (const id of want.keys()) if (!got.has(id)) flag(`missing${tag}`, id, scopeKey(v));
    }
  };
  compare([...mounted.values()].map((m) => m.view), '');
  const held = VIEWS.filter((v) => mounted.has(scopeKey(v)) || Date.now() - (openedAt.get(scopeKey(v)) ?? -1e12) < 20 * 60_000);
  for (const t of data.tasks.values()) if (!held.some((v) => matchesScope(t as Task, v))) flag('leak', t);
  for (const v of VIEWS) if (!(await open(v)) && !(await open(v))) flag('shut', scopeKey(v));
  await tick(100);
  compare(VIEWS, '2');
  const wantP = (await w.projects.listByUser(U)).map((p) => p.id).sort().join(); const gotP = [...data.projects.values()].map((p) => p.id).sort().join(); if (wantP !== gotP) flag('projects', wantP, gotP);
  const res = w.s.resyncs;
  for (const m of mounted.values()) m.leave();
  await data.dispose();
  return { bad: [...bad], resyncs: res, reads: w.s.reads };
}
const sorted = (t: Task | undefined) => t && [t.id, t.projectId, t.title, t.date, t.startAt, t.durationMin, t.status, t.version];

it('검토', async () => {
  vi.useFakeTimers();
  const rejected: string[] = [];
  process.on('unhandledRejection', (e) => rejected.push(String(e)));
  if (process.env.TRACE) { for (const seed of process.env.TRACE.split(',').map(Number)) { out(`== ${seed}`); out(JSON.stringify(await walk(seed, true))); } return; }
  const started = hr();
  const total: Record<string, number> = { n: 0, resyncs: 0 };
  const eg: Record<string, number[]> = {};
  for (let seed = Number(process.env.FROM ?? 1); hr() - started < BigInt(process.env.BUDGET ?? 60) * 1_000_000_000n; seed++) {
    const { bad, resyncs, reads } = await walk(seed);
    total.reads = (total.reads ?? 0) + reads;
    total.n = (total.n ?? 0) + 1; total.resyncs = (total.resyncs ?? 0) + (resyncs ? 1 : 0);
    for (const kind of bad) { total[kind] = (total[kind] ?? 0) + 1; eg[kind] ??= []; if ((eg[kind]?.length ?? 0) < 5) eg[kind]?.push(seed); }
  }
  out(`${JSON.stringify(total)} ${JSON.stringify(eg)} rejected=${rejected.length} ${rejected.slice(0, 2).join('/')}`);
  expect(total.n).toBeGreaterThan(0);
}, 1_500_000);
