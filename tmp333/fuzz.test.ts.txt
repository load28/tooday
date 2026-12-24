import { createHash } from 'node:crypto';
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
  const net = rng(seed ^ 0x9e3779b9);
  const LEGS = [1, 10, 150, 1000, 1, 10, 150, 1000, 4000, 1, 10, 150, 1000, 1, 10, 150, 1000, 4000, 8000, 10];
  const leg = (plain: number) => (process.env.VARY ? (LEGS[Math.floor(net() * LEGS.length)] as number) : plain);
  const t0 = Date.now();
  const digest = createHash('sha256');
  const log = (...xs: unknown[]) => {
    if (process.env.DIGEST) digest.update(`${Date.now() - t0} ${JSON.stringify(xs)}\n`);
    if (trace) out(`${Date.now() - t0} ${xs.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`);
  };
  const s = { seq: 5, pruned: 0, mode: 'ok' as Mode, lat: 20, sse: true, reads: 0, resyncs: 0, opens: 0, openFail: 0, refused: 0, openMs: 0 };
  const rows = new Map<string, { task: Task; seq: number; deletedAt?: number }>();
  for (let i = 1; i <= 5; i++) rows.set(`t${i}`, { task: { id: `t${i}`, projectId: pick(PIDS), title: 'x', date: pick(DATES), startAt: '09:00', durationMin: 30, status: 'todo', version: 1 }, seq: i });
  let signal: (() => void) | undefined;
  const notify = () => {
    if (s.sse) setTimeout(() => signal?.(), s.lat / 2);
  };
  let expired = false;
  const steady = new Map<string, Set<string>>();
  const busyIds = new Map<string, number>();
  const unsettle = (id: string) => { for (const ids of steady.values()) ids.delete(id); };
  const newest = new Map<string, number>();
  const hist = new Map<string, Task>(); const remember = (t: Task) => { hist.set(`${t.id}@${t.version}`, structuredClone(t)); }; for (const x of rows.values()) remember(x.task); const least = new Map<string, number>(); const passed = (srv: number | undefined, version: number) => srv !== undefined && (srv === -1 || srv > version); const omitted = (scope: TaskScope, v: unknown) => { const a = v as { tasks: Task[] }; const here = new Set(a.tasks.map((t) => t.id)); for (const [id, version] of heard) { const t = hist.get(`${id}@${version}`); if (t && !here.has(id) && matchesScope(t, scope) && !data.dehydrate().scopes.some((o) => scopeKey(o) !== scopeKey(scope) && matchesScope(t, o)) && passed(servedAt.get(v as object)?.get(id), version)) least.set(id, Math.max(least.get(id) ?? 0, version + 1)); } }; const servedAt = new WeakMap<object, Map<string, number>>();
  const heard = new Map<string, number>(); const hear = (v: unknown) => { const a = v as { tasks?: Task[]; task?: Task } | null; for (const t of a?.tasks ?? (a?.task ? [a.task] : [])) heard.set(t.id, Math.max(heard.get(t.id) ?? 0, t.version)); };
  const live = () => [...rows.values()].filter((x) => x.deletedAt === undefined);
  const write = (id: string, patch: TaskPatch, del = false) => {
    const row = rows.get(id);
    if (!row || row.deletedAt !== undefined) throw new Error('TASK_NOT_FOUND');
    row.task = { ...row.task, ...patch, version: row.task.version + 1 };
    row.seq = ++s.seq;
    remember(row.task);
    unsettle(id);
    if (del) row.deletedAt = Date.now();
    notify();
    return row.task;
  };
  let nextId = 6;
  const make = (id: string, t: Partial<Task>) => {
    const task: Task = { id, projectId: null, title: 'n', date: DATES[0] as string, startAt: '10:00', durationMin: 30, status: 'todo', version: 1, ...t };
    rows.set(id, { task, seq: ++s.seq });
    remember(task);
    notify();
    return task;
  };
  const wait = (ms: number, sig: AbortSignal) =>
    new Promise<void>((ok, no) => {
      if (sig.aborted) return no(sig.reason);
      const h = setTimeout(ok, ms);
      sig.addEventListener('abort', () => { clearTimeout(h); no(sig.reason); }, { once: true });
    });
  async function call<T>(kind: 'snap' | 'delta' | 'agg' | 'save', name: string, sig: AbortSignal, work: () => T, scope?: TaskScope): Promise<T> {
    if (kind !== 'save') s.reads += 1;
    const jitter = Math.floor(r() * 3) * 7;
    await wait(leg(s.lat / 2 + jitter), sig);
    const bad = s.mode === 'all' || (s.mode === 'reads' && kind !== 'save') || s.mode === kind;
    if (bad) { log('fail', name); throw new Error('503'); }
    let turn = false;
    if (process.env.TURNS && kind !== 'save') {
      const from = Date.now();
      while (busy >= 2 || lineUp[0] !== undefined && lineUp[0] !== name + from) { if (!lineUp.includes(name + from)) lineUp.push(name + from); await wait(5, sig).catch((e) => { lineUp.splice(lineUp.indexOf(name + from), 1); throw e; }); if (Date.now() - from > 10_000) { lineUp.splice(lineUp.indexOf(name + from), 1); s.refused += 1; throw new Error('503 busy'); } }
      const i = lineUp.indexOf(name + from); if (i >= 0) lineUp.splice(i, 1);
      busy += 1; turn = true;
    }
    const stuck = process.env.STUCK && kind === 'save' && net() < 0.5 ? net() : 0;
    if (stuck > 0.75) { await wait(20_000 + net() * 9_000, sig); throw new Error('timeout'); }
    const value = structuredClone(work()); if (scope) servedAt.set(value as object, new Map([...rows.values()].map((x) => [x.task.id, x.deletedAt === undefined ? x.task.version : -1])));
    if (stuck) { log('stuck', name); await wait(3_000 + net() * 26_000, sig); if (stuck > 0.5) throw new Error('timeout'); }
    if (turn) { await new Promise((ok) => setTimeout(ok, s.lat)); busy -= 1; }
    log('served', name, value as object);
    await wait(leg(s.lat / 2 + Math.floor(r() * 3) * 11), sig);
    if (kind !== 'agg') { if (scope) { try { omitted(scope, value); } catch {} } setTimeout(() => hear(value), 0); }
    return value;
  }
  let busy = 0;
  const lineUp: string[] = [];
  const transport: TaskTransport = {
    snapshot: (scope, sig) => call('snap', `snap ${scopeKey(scope)}`, sig, () => ({ tasks: live().map((x) => x.task).filter((t) => matchesScope(t, scope)), projects: PROJECTS, cursor: s.seq }), scope),
    changes: ({ cursor, limit }, sig) =>
      call('delta', `delta ${cursor}`, sig, () => {
        if (cursor > 0 && cursor < s.pruned) return null;
        const all = [...rows.values()].filter((x) => x.seq > cursor).sort((a, b) => a.seq - b.seq);
        const page = all.slice(0, Math.min(limit ?? 3, 3));
        const hasMore = all.length > page.length;
        return { tasks: page.map((x): TaskChange => ({ ...x.task, syncSeq: x.seq, deleted: x.deletedAt !== undefined })), projects: [], cursor: hasMore ? (page.at(-1)?.seq ?? cursor) : s.seq, hasMore };
      }).then((v) => {
        if (v) { setTimeout(() => { expired = false; }, 0); return v; }
        s.resyncs += 1; expired = true;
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
    if (!mounted.has(k)) { const sub = data.taskView(v).subscribeChanges(() => {}); mounted.set(k, () => sub.unsubscribe()); }
    return true;
  };
  let overdue: Task[] = live().map((x) => structuredClone(x.task));
  const cmd = (id: string, p: Promise<unknown>) => { unsettle(id); busyIds.set(id, (busyIds.get(id) ?? 0) + 1); const q = p.catch(() => {}); inFlight.add(q); void q.finally(() => { inFlight.delete(q); unsettle(id); busyIds.set(id, (busyIds.get(id) ?? 1) - 1); }); };
  const seen = { resynced: [] as string[], vanish: [] as string[], back: [] as string[], mid: [] as string[], spin: [] as string[], old: [] as string[], omit: [] as string[] };
  const look = () => {
    for (const v of VIEWS) {
      const k = scopeKey(v);
      if (!mounted.has(k)) { steady.delete(k); continue; }
      const shown = new Map([...data.taskView(v).values()].map((t) => [t.id, t.version]));
      const ids = steady.get(k) ?? new Set<string>();
      steady.set(k, ids);
      for (const id of ids) if (!shown.has(id) && !busyIds.get(id)) { ids.delete(id); (expired ? seen.resynced : seen.vanish).push(`${id}@${k}`); log('사라짐', id, k); }
      for (const [id, version] of shown) { const row = rows.get(id); if (!busyIds.get(id) && row && row.deletedAt === undefined && row.task.version === version && matchesScope(row.task, v)) ids.add(id); }
    }
    if (process.env.DIGEST) log('SCREEN', VIEWS.map((v) => (mounted.has(scopeKey(v)) ? [...data.taskView(v).values()].map((t) => [t.id, t.title, t.date, t.projectId, t.status, t.version]) : null)), data.dehydrate().cursor, data.projects.size);
    for (const v of VIEWS) if (mounted.has(scopeKey(v))) for (const t of data.taskView(v).values()) { if (busyIds.get(t.id)) continue; const top = heard.get(t.id) ?? 0; if (expired) continue; if (t.version < top) { seen.old.push(`${t.id}@${scopeKey(v)} ${top}>${t.version}`); log('들은 것보다 옛것', t.id, top, t.version, scopeKey(v)); } else if (t.version < (least.get(t.id) ?? 0)) { seen.omit.push(`${t.id}@${scopeKey(v)} ${t.version}`); log('빠졌다고 들은 것', t.id, t.version, scopeKey(v)); } }
    for (const t of data.tasks.values()) { if (busyIds.get(t.id)) continue; const top = newest.get(t.id) ?? 0; if (t.version < top) { seen.back.push(`${t.id} ${top}>${t.version}`); log('되돌아감', t.id, top, t.version); } newest.set(t.id, t.version); }
  };
  const run4 = async (ms: number) => { for (let left = ms; left >= 0; left -= 40) { await tick(Math.min(40, left)); look(); } };
  const compare = (bad: { ghost: string[]; missing: string[]; stale: string[] }) => {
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
  };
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
    else if (op < 0.6) { const x = pick(live()); if (x) { log('REMOTE', x.task.id); write(x.task.id, patch()); } }
    else if (op < 0.65) { const x = pick(live()); if (x) { log('REMOTE-DEL', x.task.id); write(x.task.id, {}, true); } }
    else if (op < 0.68) { const id = `t${nextId++}`; log('REMOTE-NEW', id); make(id, { projectId: pick(PIDS), date: pick(DATES) }); }
    else if (op < 0.71) overdue = live().map((x) => structuredClone(x.task));
    else if (op < 0.8) { s.mode = pick(['ok', 'ok', 'reads', 'snap', 'delta', 'all'] as const); log('MODE', s.mode); }
    else if (op < 0.86) { s.lat = pick([2, 20, 300, 2000]); log('LAT', s.lat); }
    else if (op < 0.92) { s.sse = !s.sse; log('SSE', s.sse); if (s.sse) signal?.(); }
    else {
      await tick(pick([RETENTION, 6 * 60_000]));
      const old = [...rows.values()].filter((x) => x.deletedAt !== undefined && x.deletedAt < Date.now() - RETENTION + 60_000);
      if (old.length) { s.pruned = Math.max(s.pruned, ...old.map((x) => x.seq)); for (const x of old) rows.delete(x.task.id); log('PRUNE', s.pruned); }
    }
    await run4(pick([0, 0, 3, 11, 40, 200, 700, 4000]));
    if (process.env.MID && net() < 0.06) {
      const before = { mode: s.mode, sse: s.sse };
      s.mode = 'ok'; s.sse = true; signal?.(); await tick(100_000); look();
      const mid = { ghost: [], missing: [], stale: [] }; compare(mid); seen.mid.push(...Object.entries(mid).flatMap(([k, xs]) => xs.map((x) => `${k} ${x}`)));
      log('MID', mid); Object.assign(s, before);
    }
  }
  s.mode = 'ok'; s.lat = 20; s.sse = true; signal?.();
  await tick(120_000);
  const stuckSave = !(await settled(Promise.all([...inFlight])));
  const bad = { ghost: [] as string[], missing: [] as string[], stale: [] as string[], shut: stuckSave ? ['save'] : ([] as string[]) };
  for (const v of VIEWS) {
    let ok = false;
    for (let again = 0; again < 2 && !ok; again++) await settled(open(v).then((x) => { ok = x; }), 60_000);
    if (!ok) bad.shut.push(scopeKey(v));
  }
  await tick(5000);
  compare(bad); look(); log('쉼');
  await tick(90_000); const calm = s.reads; await tick(4 * 60_000); if (s.reads !== calm) seen.spin.push(`${s.reads - calm}`);
  for (const leave of mounted.values()) leave();
  await data.dispose();
  if (process.env.DIGEST) out(`d ${seed} ${s.reads} ${digest.digest('hex')}`);
  return { bad: { ...bad, ...seen }, reads: s.reads, resyncs: s.resyncs, opens: s.opens, openFail: s.openFail, refused: s.refused, openMs: s.openMs };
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
  const total = { n: 0, ghost: 0, missing: 0, stale: 0, shut: 0, resynced: 0, vanish: 0, back: 0, mid: 0, spin: 0, old: 0, omit: 0, reads: 0, resyncs: 0, opens: 0, openFail: 0, refused: 0, openMs: 0 };
  const seeds: Record<string, string[]> = { ghost: [], missing: [], stale: [], shut: [], resynced: [], vanish: [], back: [], mid: [], spin: [], old: [], omit: [] };
  const until = Number(process.env.N ?? 1e9);
  for (let seed = from; seed < from + until && hr() - started < BigInt(process.env.BUDGET ?? 60) * 1_000_000_000n; seed++) {
    const { bad, ...counts } = await run(seed, Number(process.env.STEPS ?? 25));
    total.n += 1; for (const k of ['reads', 'resyncs', 'opens', 'openFail', 'refused', 'openMs'] as const) total[k] += counts[k];
    for (const k of ['ghost', 'missing', 'stale', 'shut', 'resynced', 'vanish', 'back', 'mid', 'spin', 'old', 'omit'] as const) if (bad[k].length) { total[k] += 1; if ((seeds[k]?.length ?? 0) < 12) seeds[k]?.push(`${seed}:${bad[k][0]}`); }
  }
  out(JSON.stringify(total)); out(JSON.stringify(seeds)); out(`rejected ${rejected.length} ${rejected.slice(0, 3).join(' / ')}`);
  expect(total.n).toBeGreaterThan(0);
}, 1_500_000);
