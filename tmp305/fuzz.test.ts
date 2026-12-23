import { appendFileSync } from 'node:fs';
import type { Project, Task, TaskChange, TaskPatch, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';

const hr = process.hrtime.bigint.bind(process.hrtime);
const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/out.txt', `${line}\n`);
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PROJECTS: Project[] = [
  { id: 'p1', name: 'A', color: 'blue' },
  { id: 'p2', name: 'B', color: 'mint' },
];
const DATES = ['2026-09-16', '2026-09-23', '2026-08-01'];
const PIDS = ['p1', 'p2', null];
type View = Exclude<TaskScope, { kind: 'projects' }>;
const VIEWS: View[] = [
  { kind: 'range', from: '2026-09-14', to: '2026-09-20' },
  { kind: 'range', from: '2026-09-21', to: '2026-09-27' },
  { kind: 'project', projectId: 'p1' },
  { kind: 'project', projectId: 'p2' },
  { kind: 'task', id: 't1' },
];
type Mode = 'ok' | 'reads' | 'snap' | 'delta' | 'all';
const RETENTION = 10 * 60_000;

async function run(seed: number, steps: number, trace = false) {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  vi.spyOn(Math, 'random').mockImplementation(rng(seed ^ 0x5bd1e995));
  const t0 = Date.now();
  const log = (...xs: unknown[]) => {
    if (trace) out(`${Date.now() - t0} ${xs.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`);
  };
  const s = { seq: 5, pruned: 0, mode: 'ok' as Mode, lat: 20, saveLat: 20, sse: true, reads: 0, resyncs: 0, opens: 0, openFail: 0, refused: 0, openMs: 0 };
  const rows = new Map<string, { task: Task; seq: number; deletedAt?: number }>();
  for (let i = 1; i <= 5; i++) rows.set(`t${i}`, { task: { id: `t${i}`, projectId: pick(PIDS), title: 'x', date: pick(DATES), startAt: '09:00', durationMin: 30, status: 'todo', version: 1 }, seq: i });
  const seen = new Map<string, Set<string>>();
  const busy2 = new Map<string, number>();
  const vanished: string[] = [];
  const wrote = (id: string) => { const x = rows.get(id); for (const v of VIEWS) if (!x || x.deletedAt !== undefined || !matchesScope(x.task, v)) seen.get(scopeKey(v))?.delete(id); };
  let signal: (() => void) | undefined;
  const notify = () => {
    if (s.sse) setTimeout(() => signal?.(), s.lat / 2);
  };
  const live = () => [...rows.values()].filter((x) => x.deletedAt === undefined);
  const write = (id: string, patch: TaskPatch, del = false) => {
    const row = rows.get(id);
    if (!row || row.deletedAt !== undefined) throw new Error('TASK_NOT_FOUND');
    row.task = { ...row.task, ...patch, version: row.task.version + 1 };
    row.seq = ++s.seq;
    if (del) row.deletedAt = Date.now();
    wrote(id);
    notify();
    return row.task;
  };
  let nextId = 6;
  const make = (id: string, t: Partial<Task>) => {
    const task: Task = { id, projectId: null, title: 'n', date: DATES[0] as string, startAt: '10:00', durationMin: 30, status: 'todo', version: 1, ...t };
    rows.set(id, { task, seq: ++s.seq });
    notify();
    return task;
  };
  const wait = (ms: number, sig: AbortSignal) =>
    new Promise<void>((ok, no) => {
      if (sig.aborted) return no(sig.reason);
      const h = setTimeout(ok, ms);
      sig.addEventListener('abort', () => { clearTimeout(h); no(sig.reason); }, { once: true });
    });
  async function call<T>(kind: 'snap' | 'delta' | 'agg' | 'save', name: string, sig: AbortSignal, work: () => T): Promise<T> {
    if (kind !== 'save') s.reads += 1;
    const jitter = Math.floor(r() * 3) * 7;
    const lat = () => (kind === 'save' ? s.saveLat : s.lat);
    await wait(lat() / 2 + jitter, sig);
    const bad = s.mode === 'all' || (s.mode === 'reads' && kind !== 'save') || s.mode === kind;
    if (bad) { log('fail', name); throw new Error('503'); }
    let turn = false;
    if (process.env.TURNS && kind !== 'save') {
      const from = Date.now();
      while (busy >= 2 || lineUp[0] !== undefined && lineUp[0] !== name + from) { if (!lineUp.includes(name + from)) lineUp.push(name + from); await wait(5, sig).catch((e) => { lineUp.splice(lineUp.indexOf(name + from), 1); throw e; }); if (Date.now() - from > 10_000) { lineUp.splice(lineUp.indexOf(name + from), 1); s.refused += 1; throw new Error('503 busy'); } }
      const i = lineUp.indexOf(name + from); if (i >= 0) lineUp.splice(i, 1);
      busy += 1; turn = true;
    }
    const value = structuredClone(work());
    if (turn) { await new Promise((ok) => setTimeout(ok, s.lat)); busy -= 1; }
    log('served', name, value as object);
    await wait(lat() / 2 + Math.floor(r() * 3) * 11, sig);
    return value;
  }
  let busy = 0;
  const lineUp: string[] = [];
  const transport: TaskTransport = {
    snapshot: (scope, sig) => call('snap', `snap ${scopeKey(scope)}`, sig, () => ({ tasks: live().map((x) => x.task).filter((t) => matchesScope(t, scope)), projects: PROJECTS, cursor: s.seq })),
    changes: ({ cursor, limit }, sig) =>
      call('delta', `delta ${cursor}`, sig, () => {
        if (cursor > 0 && cursor < s.pruned) return null;
        const all = [...rows.values()].filter((x) => x.seq > cursor).sort((a, b) => a.seq - b.seq);
        const page = all.slice(0, Math.min(limit ?? 3, 3));
        const hasMore = all.length > page.length;
        return { tasks: page.map((x): TaskChange => ({ ...x.task, syncSeq: x.seq, deleted: x.deletedAt !== undefined })), projects: [], cursor: hasMore ? (page.at(-1)?.seq ?? cursor) : s.seq, hasMore };
      }).then((v) => {
        if (v) return v;
        s.resyncs += 1;
        throw new SyncCursorExpiredError();
      }),
    update: ({ id, patch }, sig) => call('save', `save ${id}`, sig, () => ({ task: write(id, patch) })),
    create: (input, sig) => call('save', `create ${input.id}`, sig, () => ({ task: make(input.id, { ...input }) })),
    remove: (id, sig) => call('save', `remove ${id}`, sig, () => { write(id, {}, true); return { id }; }),
    createProject: async () => { throw new Error('no'); },
    subscribe: (cb) => { signal = cb; if (s.sse) setTimeout(cb, s.lat); return () => { signal = undefined; }; },
    summaries: (sig) => call('agg', 'sum', sig, () => ({ projects: [] })),
    insights: async () => EMPTY_INSIGHTS,
  };
  const w0 = VIEWS[0] as View;
  const initial = process.env.INIT ? { userId: 'u1', cursor: s.seq, tasks: live().map((x) => structuredClone(x.task)).filter((t) => matchesScope(t, w0)), projects: PROJECTS, scopes: [{ kind: 'projects' as const }, w0] } : undefined;
  const data = createTaskServerCache('u1', transport, { initial });
  const mounted = new Map<string, () => void>();
  const inFlight = new Set<Promise<unknown>>();
  const open = async (v: View) => {
    const k = scopeKey(v);
    if (mounted.has(k)) return true;
    s.opens += 1; const at = Date.now();
    try { await data.preload(v); s.openMs += Date.now() - at; } catch { s.openFail += 1; return false; }
    if (!mounted.has(k)) { const sub = data.taskView(v).subscribeChanges(() => {}); mounted.set(k, () => { sub.unsubscribe(); seen.delete(k); }); seen.set(k, new Set()); }
    return true;
  };
  let overdue: Task[] = live().map((x) => structuredClone(x.task));
  const look = () => {
    for (const v of VIEWS) {
      const k = scopeKey(v); const before = seen.get(k);
      if (!before || !mounted.has(k)) continue;
      const shown = new Set([...data.taskView(v).values()].map((t) => t.id));
      for (const id of before) if (!shown.has(id) && !busy2.get(id)) { vanished.push(`${id}@${k}`); before.delete(id); log('사라짐', id, k); }
      for (const id of shown) if (!busy2.get(id) && live().some((x) => x.task.id === id && matchesScope(x.task, v))) before.add(id);
    }
  };
  let lastId = '';
  const cmd = (id: string, p: Promise<unknown>) => { lastId = id; busy2.set(id, (busy2.get(id) ?? 0) + 1); void p.catch(() => {}).finally(() => busy2.set(id, (busy2.get(id) ?? 1) - 1)); const q = p.catch(() => {}); inFlight.add(q); void q.finally(() => inFlight.delete(q)); };
  const settled = async (p: Promise<unknown>, ms = 90_000) => { let done = false; void p.finally(() => { done = true; }); for (let t = 0; t < ms && !done; t += 500) await tick(500); return done; };
  await settled(open(VIEWS[0] as View));
  for (let i = 0; i < steps; i++) {
    const op = r();
    const patch = (): TaskPatch => pick([{ status: 'done' as const }, { status: 'todo' as const }, { date: pick(DATES) }, { projectId: pick(PIDS) }]);
    if (op < 0.2) { const v = pick(VIEWS); log('OPEN', scopeKey(v)); void open(v); }
    else if (op < 0.28) { const k = pick([...mounted.keys(), '']); log('CLOSE', k); mounted.get(k)?.(); mounted.delete(k); }
    else if (op < 0.36) { const t = pick([...data.tasks.values()]); if (t) { log('SAVE', t.id); const p = patch(); cmd(t.id, 'status' in p && p.status ? data.commands.setTaskStatus({ taskId: t.id, status: p.status }) : 'date' in p && p.date ? data.commands.moveTaskToDate({ taskId: t.id, date: p.date }) : data.commands.moveTaskToProject({ taskId: t.id, projectId: ('projectId' in p ? p.projectId : null) ?? null })); } }
    else if (op < 0.44) { const t = pick(overdue); if (t) { log('KNOWN', t.id); cmd(t.id, r() < 0.5 ? data.commands.setTaskStatus({ taskId: t.id, status: 'done', task: t }) : data.commands.moveTaskToDate({ taskId: t.id, date: DATES[0] as string, task: t })); } }
    else if (op < 0.47) { const id = `t${nextId++}`; log('CREATE', id); cmd(id, data.commands.createTask({ id, title: 'n', projectId: pick(PIDS), date: pick(DATES), startAt: '10:00', durationMin: 30 })); }
    else if (op < 0.5) { const t = pick([...data.tasks.values()]); if (t) { log('DELETE', t.id); cmd(t.id, data.commands.deleteTask({ taskId: t.id })); } }
    else if (op < 0.6) { const own = rows.get(lastId); const x = own && own.deletedAt === undefined && r() < 0.4 ? own : pick(live()); if (x) { log('REMOTE', x.task.id); write(x.task.id, patch()); } }
    else if (op < 0.65) { const x = pick(live()); if (x) { log('REMOTE-DEL', x.task.id); write(x.task.id, {}, true); } }
    else if (op < 0.68) { const id = `t${nextId++}`; log('REMOTE-NEW', id); make(id, { projectId: pick(PIDS), date: pick(DATES) }); }
    else if (op < 0.71) overdue = live().map((x) => structuredClone(x.task));
    else if (op < 0.8) { s.mode = pick(['ok', 'ok', 'reads', 'snap', 'delta', 'all'] as const); log('MODE', s.mode); }
    else if (op < 0.86) { s.lat = pick([2, 20, 300, 2000]); s.saveLat = pick([2, 20, 300, 2000]); log('LAT', s.lat, s.saveLat); }
    else if (op < 0.92) { s.sse = !s.sse; log('SSE', s.sse); if (s.sse) signal?.(); }
    else {
      await tick(pick([RETENTION, 6 * 60_000]));
      const old = [...rows.values()].filter((x) => x.deletedAt !== undefined && x.deletedAt < Date.now() - RETENTION + 60_000);
      if (old.length) { s.pruned = Math.max(s.pruned, ...old.map((x) => x.seq)); for (const x of old) rows.delete(x.task.id); log('PRUNE', s.pruned); }
    }
    await tick(pick([0, 0, 3, 11, 40, 200, 700, 4000]));
    look();
  }
  s.mode = 'ok'; s.lat = 20; s.saveLat = 20; s.sse = true; signal?.();
  await tick(120_000);
  const stuckSave = !(await settled(Promise.all([...inFlight])));
  const bad = { vanish: vanished, ghost: [] as string[], missing: [] as string[], stale: [] as string[], shut: stuckSave ? ['save'] : ([] as string[]) };
  for (const v of VIEWS) {
    let ok = false;
    for (let again = 0; again < 2 && !ok; again++) await settled(open(v).then((x) => { ok = x; }), 60_000);
    if (!ok) bad.shut.push(scopeKey(v));
  }
  await tick(5000);
  for (const v of VIEWS) {
    if (!mounted.has(scopeKey(v))) continue;
    const want = new Map(live().map((x) => x.task).filter((t) => matchesScope(t, v)).map((t) => [t.id, t]));
    const got = new Map([...data.taskView(v).values()].map((t) => [t.id, t as Task]));
    for (const [id, t] of got) {
      const w = want.get(id);
      if (!w) (rows.get(id)?.deletedAt === undefined && rows.has(id) ? bad.stale : bad.ghost).push(`${id}@${scopeKey(v)}`);
      else if (w.version !== t.version) bad.stale.push(`${id}@${scopeKey(v)}`);
    }
    for (const id of want.keys()) if (!got.has(id)) bad.missing.push(`${id}@${scopeKey(v)}`);
  }
  for (const leave of mounted.values()) leave();
  await data.dispose();
  return { bad, reads: s.reads, resyncs: s.resyncs, opens: s.opens, openFail: s.openFail, refused: s.refused, openMs: s.openMs };
}

it('무작위', async () => {
  vi.useFakeTimers();
  const rejected: string[] = [];
  process.on('unhandledRejection', (e) => rejected.push(String(e)));
  const from = Number(process.env.FROM ?? 0);
  const only = process.env.TRACE;
  if (only) {
    for (const seed of only.split(',').map(Number)) { out(`== ${seed}`); out(JSON.stringify((await run(seed, Number(process.env.STEPS ?? 25), true)).bad)); }
    return;
  }
  const started = hr();
  const total = { n: 0, vanish: 0, ghost: 0, missing: 0, stale: 0, shut: 0, reads: 0, resyncs: 0, opens: 0, openFail: 0, refused: 0, openMs: 0 };
  const seeds: Record<string, string[]> = { vanish: [], ghost: [], missing: [], stale: [], shut: [] };
  const until = Number(process.env.N ?? 1e9);
  for (let seed = from; seed < from + until && hr() - started < BigInt(process.env.BUDGET ?? 60) * 1_000_000_000n; seed++) {
    const { bad, ...counts } = await run(seed, Number(process.env.STEPS ?? 25));
    total.n += 1; for (const k of ['reads', 'resyncs', 'opens', 'openFail', 'refused', 'openMs'] as const) total[k] += counts[k];
    for (const k of ['vanish', 'ghost', 'missing', 'stale', 'shut'] as const) if (bad[k].length) { total[k] += 1; if ((seeds[k]?.length ?? 0) < 12) seeds[k]?.push(`${seed}:${bad[k][0]}`); }
  }
  out(JSON.stringify(total)); out(JSON.stringify(seeds)); out(`rejected ${rejected.length} ${rejected.slice(0, 3).join(' / ')}`);
  expect(total.n).toBeGreaterThan(0);
}, 1_500_000);
