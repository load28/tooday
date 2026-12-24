import { appendFileSync } from 'node:fs';
import type { Project, ProjectChange, Task, TaskChange, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const hr = process.hrtime.bigint.bind(process.hrtime);
const out = (x: string) => appendFileSync(process.env.OUT ?? '/tmp/out.txt', `${x}\n`);
const REAL = process.env.REALTIME !== '0';
function rng(a: number) { return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
type View = Exclude<TaskScope, { kind: 'projects' }>;
const VIEWS: View[] = [{ kind: 'range', from: '2026-09-14', to: '2026-09-20' }, { kind: 'project', projectId: 'p1' }, { kind: 'task', id: 't1' }];
type Call = { name: string; work: () => unknown; value?: unknown; served: boolean; ok(v: unknown): void; no(e: unknown): void };
async function run(seed: number, steps: number, trace: boolean) {
  const r = rng(seed); const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  vi.spyOn(Math, 'random').mockImplementation(rng(seed ^ 0x5bd1e995));
  let tick = 0; const bad = new Map<string, string>();
  const log = (x: string) => { if (trace) out(`${tick} ${x}`); };
  const flag = (k: string, w: string) => { if (!bad.has(k)) bad.set(k, `${w}@${tick}`); log(`!! ${k} ${w}`); };
  let calls: Call[] = []; let seq = 10, pruned = 0, disposed = false, after = 0, asked = 0;
  type Row = { p: Project; seq: number; born: number; dead?: number; names: number[]; mine?: boolean };
  const ps = new Map<string, Row>(); for (const id of ['p1', 'p2']) ps.set(id, { p: { id, name: `${id}#0`, color: 'blue' }, seq: ps.size + 1, born: -1, names: [-1] });
  let t1: { t: Task; seq: number } = { t: { id: 't1', projectId: 'p1', title: 'x', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 }, seq: 3 };
  const live = () => [...ps.values()].filter((x) => x.dead === undefined);
  let signal: (() => void) | undefined;
  const call = <T,>(name: string, sig: AbortSignal, work: () => T) => new Promise<T>((ok, no) => {
    if (disposed) { after += 1; log(`AFTER ${name} aborted=${sig.aborted}`); }
    if (sig.aborted) return no(sig.reason);
    asked += 1; log(`ask ${name}`);
    const c: Call = { name, work, served: false, ok: ok as (v: unknown) => void, no }; calls.push(c);
    sig.addEventListener('abort', () => { calls = calls.filter((x) => x !== c); no(sig.reason); }, { once: true });
  });
  const serve = (c: Call) => { if (!c.served) { c.served = true; c.value = structuredClone(c.work()); log(`serve ${c.name}`); } };
  const deliver = (c: Call) => { serve(c); calls = calls.filter((x) => x !== c); log(`deliver ${c.name}`); c.ok(c.value); };
  const transport: TaskTransport = {
    snapshot: (scope, sig) => call(`snap ${scope.kind}`, sig, () => ({ tasks: [t1.t].filter((t) => matchesScope(t, scope)), projects: live().map((x) => x.p), cursor: seq })),
    changes: async ({ cursor }, sig) => { const v = await call(`delta ${cursor}`, sig, () => { if (cursor > 0 && cursor < pruned) return null; return { tasks: t1.seq > cursor ? [{ ...t1.t, syncSeq: t1.seq, deleted: false } as TaskChange] : [], projects: [...ps.values()].filter((x) => x.seq > cursor).map((x) => ({ ...x.p, syncSeq: x.seq, deleted: x.dead !== undefined }) as ProjectChange), cursor: seq, hasMore: false }; }); if (!v) throw new SyncCursorExpiredError(); return v; },
    update: ({ patch }, sig) => call('save', sig, () => { t1 = { t: { ...t1.t, ...patch, version: t1.t.version + 1 }, seq: ++seq }; signal?.(); return { task: t1.t }; }),
    create: async () => { throw new Error('no'); }, remove: async () => { throw new Error('no'); },
    createProject: (input, sig) => call(`make ${input.id}`, sig, () => { const p = { ...input, name: `${input.id}#0` } as Project; ps.set(p.id, { p, seq: ++seq, born: tick, names: [tick] }); signal?.(); return { project: p, syncSeq: seq }; }),
    subscribe: (cb) => { signal = cb; return () => { signal = undefined; }; },
    summaries: (sig) => call('agg', sig, () => ({ projects: [] })), insights: async () => EMPTY_INSIGHTS,
  };
  const data = createTaskServerCache('u1', transport, { gcTime: pick([400, 300_000]), realtime: REAL });
  let openedAt = 0, readyNow = false;
  const nameAt = (x: Row, at: number) => x.names.filter((n) => n < at).length - 1;
  data.projects.on('status:change', ({ status }) => { log(`projects ${status}`); if (status === 'loading') openedAt = tick; if (status === 'ready') readyNow = true; });
  const again = data.projects.reload.bind(data.projects); let reloading = false;
  (data.projects as { reload: () => Promise<void> }).reload = () => { if (!reloading) { reloading = true; openedAt = tick; log('reload'); } const p = again(); const end = () => { reloading = false; }; void p.then(end, end); return p; };
  const seen = () => {
    if (data.projects.status !== 'ready' || !readyNow) return; readyNow = false;
    for (const x of ps.values()) {
      const got = data.projects.get(x.p.id);
      if (x.dead === undefined && x.born < openedAt && !got) flag('early', x.p.id);
      if (got && x.dead !== undefined && x.dead < openedAt) flag('deadEarly', x.p.id);
      if (got && Number(got.name.split('#')[1]) < nameAt(x, openedAt)) flag('old', x.p.id);
    }
  };
  const subs: (() => void)[] = []; const waits: { what: string; done: boolean }[] = [];
  const go = (what: string, p: Promise<unknown>, then?: () => void) => { const w = { what, done: false }; waits.push(w); void p.then(() => { w.done = true; then?.(); }, () => { w.done = true; }); };
  const keep = (c: { subscribeChanges(f: () => void): { unsubscribe(): void } }) => { const s = c.subscribeChanges(() => {}); subs.push(() => s.unsubscribe()); };
  const open = (v: View) => go(`open ${v.kind}`, data.preload(v), () => { if (disposed) return; keep(data.taskView(v)); keep(data.projectView()); });
  const list = () => go('list', data.preload({ kind: 'projects' }), () => { if (!disposed) keep(data.projectView()); });
  const mine: string[] = [];
  const look = () => {
    seen(); const st = data.projects.status;
    if (st === 'loading' && !calls.some((c) => c.name.startsWith('snap')) && !disposed) flag('stuck', calls.map((c) => c.name).join());
    if (st === 'error' && reloading && !calls.some((c) => c.name.startsWith('snap')) && !disposed) flag('stuckReload', calls.map((c) => c.name).join());
    if (st !== 'ready' && !disposed && waits.some((w) => !w.done && (w.what === 'list' || w.what === 'make')) && !calls.some((c) => c.name === 'snap projects')) flag('blocked', calls.map((c) => c.name).join());
    if (st === 'ready' && !disposed) for (const id of mine) if (ps.has(id) && ps.get(id)?.dead === undefined && !data.projects.has(id)) flag('mineLost', id);
  };
  const settle = async () => { const k = r() < 0.5 ? -1 : Math.floor(r() * 12); if (k < 0) { await vi.advanceTimersByTimeAsync(0); look(); } else for (let i = 0; i < k; i++) await null; };
  let next = 3;
  for (let i = 0; i < steps; i++) {
    tick += 1; const op = r();
    if (op < 0.2) { const v = pick(VIEWS); log(`OPEN ${v.kind}`); open(v); }
    else if (op < 0.27) { log('LIST'); list(); }
    else if (op < 0.28) { log('HOOK'); const v = data.projectView(); if (v.status !== 'error') keep(v); }
    else if (op < 0.29) { log('SUM'); go('sum', data.preloadSummaries()); }
    else if (op < 0.31) { log('SAVE'); if (data.tasks.has('t1')) go('save', data.commands.setTaskStatus({ taskId: 't1', status: pick(['done', 'todo'] as const) })); }
    else if (op < 0.34) { const id = `p${next++}`; log(`MAKE ${id}`); go('make', data.commands.createProject({ id, name: id, color: 'blue' }), () => { mine.push(id); }); }
    else if (op < 0.38) { const id = `p${next++}`; log(`R-NEW ${id}`); ps.set(id, { p: { id, name: `${id}#0`, color: 'mint' }, seq: ++seq, born: tick, names: [tick] }); signal?.(); }
    else if (op < 0.42) { const x = pick(live()); if (x) { x.p = { ...x.p, name: `${x.p.id}#${x.names.length}` }; x.names.push(tick); x.seq = ++seq; log(`R-NAME ${x.p.name}`); signal?.(); } }
    else if (op < 0.46) { const x = pick(live()); if (x && x.p.id !== 'p1') { x.dead = tick; x.seq = ++seq; log(`R-DEL ${x.p.id}`); signal?.(); } }
    else if (op < 0.62) { const c = pick(calls.filter((x) => !x.served)); if (c) serve(c); }
    else if (op < 0.82) { const c = pick(calls); if (c) deliver(c); }
    else if (op < 0.9) { const c = pick(calls); if (c) { calls = calls.filter((x) => x !== c); log(`fail ${c.name}`); c.no(new Error('503')); } }
    else if (op < 0.94) { log('LEAVE'); for (const s of subs.splice(0)) s(); }
    else if (op < 0.98) { log('1s'); await vi.advanceTimersByTimeAsync(1_000); look(); }
    else if (process.env.PRUNE) { const old = [...ps.values()].filter((x) => x.dead !== undefined); pruned = Math.max(pruned, ...old.map((x) => x.seq)); for (const x of old) ps.delete(x.p.id); log('PRUNE'); }
    await settle();
  }
  if (r() < 0.25) {
    disposed = true; tick += 1; log('DISPOSE'); await data.dispose().catch((e) => flag('disposeError', String(e))); await vi.advanceTimersByTimeAsync(60_000);
    if (after) flag('afterDispose', String(after));
    for (const w of waits) if (!w.done) flag('disposeHang', w.what);
    return { bad, asked };
  }
  const drain = async () => { for (let i = 0; i < 400; i++) { await vi.advanceTimersByTimeAsync(0); look(); const c = calls[0]; if (!c) { await vi.advanceTimersByTimeAsync(5_000); if (!calls.length) return; continue; } deliver(c); } flag('endless', calls.map((c) => c.name).join()); };
  signal?.(); await drain(); signal?.(); await drain();
  for (const w of waits) if (!w.done) flag('hang', w.what);
  const compare = (k: string) => { if (data.projects.status !== 'ready') return; const got = new Map([...data.projects.values()].map((p) => [p.id, p.name])); for (const x of live()) if (!got.has(x.p.id)) flag(`${k}Missing`, x.p.id); else if (got.get(x.p.id) !== x.p.name) flag(`${k}Stale`, x.p.id); for (const id of got.keys()) if (ps.get(id)?.dead !== undefined || !ps.has(id)) flag(`${k}Ghost`, id); };
  if (REAL) compare('rest');
  for (const v of VIEWS) { let ok = false; void data.preload(v).then(() => { ok = true; }, () => {}); await drain(); if (!ok) flag('shut', v.kind); }
  void data.pull().catch(() => {}); await drain(); compare('end');
  await data.dispose(); return { bad, asked };
}
it('손으로', async () => {
  vi.useFakeTimers(); const rejected: string[] = []; process.on('unhandledRejection', (e) => rejected.push(String(e)));
  const steps = Number(process.env.STEPS ?? 16), from = Number(process.env.FROM ?? 0);
  if (process.env.TRACE) { for (const s of process.env.TRACE.split(',')) { out(`== ${s}`); await run(Number(s), steps, true); } return; }
  const t0 = hr(); const n: Record<string, number> = { n: 0, asked: 0 }; const eg: Record<string, string[]> = {};
  for (let s = from; hr() - t0 < BigInt(process.env.BUDGET ?? 40) * 1_000_000_000n; s++) { const x = await run(s, steps, false); n.n! += 1; n.asked! += x.asked; for (const [k, w] of x.bad) { n[k] = (n[k] ?? 0) + 1; eg[k] ??= []; if (eg[k]!.length < 3) eg[k]!.push(`${s}:${w}`); } }
  out(`${JSON.stringify(n)} ${JSON.stringify(eg)} rejected ${rejected.length} ${[...new Set(rejected)].slice(0, 3).join('/')}`); expect(n.n).toBeGreaterThan(0);
}, 600_000);
