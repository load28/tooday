import { appendFileSync } from 'node:fs';
import type { Project, ProjectChange, Task, TaskChange, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';

const hr = process.hrtime.bigint.bind(process.hrtime);
const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/out.txt', `${line}\n`);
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
type View = Exclude<TaskScope, { kind: 'projects' }>;
const VIEWS: View[] = [
  { kind: 'range', from: '2026-09-14', to: '2026-09-20' },
  { kind: 'project', projectId: 'p1' },
  { kind: 'task', id: 't1' },
];
const KINDS = ['early', 'old', 'stuck', 'hook', 'shut', 'missing', 'ghost', 'stale', 'slow', 'midMissing', 'midGhost', 'midStale'] as const;
type Kind = (typeof KINDS)[number];

async function run(seed: number, steps: number, trace = false) {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  vi.spyOn(Math, 'random').mockImplementation(rng(seed ^ 0x5bd1e995));
  const t0 = Date.now();
  const log = (...xs: unknown[]) => { if (trace) out(`${Date.now() - t0} ${xs.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`); };
  const bad = new Map<Kind, string>();
  const flag = (kind: Kind, what: string) => { if (!bad.has(kind)) bad.set(kind, what); log('!!', kind, what); };
  const s = { seq: 10, pruned: 0, fail: '' as string, hang: '' as string, sse: true, inFlight: 0, asked: 0, lat: 20 };
  type Row = { p: Project; seq: number; n: number; dead?: number; born: number; renamed: number[] };
  const ps = new Map<string, Row>();
  for (const id of ['p1', 'p2']) ps.set(id, { p: { id, name: `${id}#0`, color: 'blue' }, seq: ps.size + 1, n: 0, born: t0 - 1, renamed: [t0 - 1] });
  const task = (id: string): Task => ({ id, projectId: 'p1', title: 'x', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 });
  const ts = new Map([['t1', { t: task('t1'), seq: 3 }], ['t2', { t: task('t2'), seq: 4 }]]);
  let signal: (() => void) | undefined;
  const notify = () => { if (s.sse) setTimeout(() => signal?.(), s.lat / 2); };
  const live = () => [...ps.values()].filter((x) => x.dead === undefined);
  const LEG = [1, 5, 20, 20, 150, 600, 2500];
  async function call<T>(name: string, sig: AbortSignal, work: () => T): Promise<T> {
    s.asked += 1; s.inFlight += 1;
    const leg = () => (s.lat === 20 ? 10 : pick(LEG));
    const wait = (ms: number) => new Promise<void>((ok, no) => {
      if (sig.aborted) return no(sig.reason);
      const h = setTimeout(ok, ms);
      sig.addEventListener('abort', () => { clearTimeout(h); no(sig.reason); }, { once: true });
    });
    try {
      const hung = s.hang !== '' && name.startsWith(s.hang);
      const fails = s.fail === 'all' || (s.fail !== '' && name.startsWith(s.fail));
      log('ask', name, hung ? 'hang' : fails ? 'fail' : '');
      if (hung) { await wait(30_000); throw new Error('timeout'); }
      await wait(leg());
      if (fails) throw new Error('503');
      const value = structuredClone(work());
      log('served', name);
      await wait(leg());
      log('answer', name);
      return value;
    } finally { s.inFlight -= 1; }
  }
  const transport: TaskTransport = {
    snapshot: (scope, sig) => call(`snap ${scopeKey(scope)}`, sig, () => ({ tasks: [...ts.values()].map((x) => x.t).filter((t) => matchesScope(t, scope)), projects: live().map((x) => x.p), cursor: s.seq })),
    changes: async ({ cursor }, sig) => {
      const v = await call(`delta ${cursor}`, sig, () => {
        if (cursor > 0 && cursor < s.pruned) return null;
        const all = [
          ...[...ps.values()].filter((x) => x.seq > cursor).map((x) => ({ seq: x.seq, project: { ...x.p, syncSeq: x.seq, deleted: x.dead !== undefined } as ProjectChange })),
          ...[...ts.values()].filter((x) => x.seq > cursor).map((x) => ({ seq: x.seq, task: { ...x.t, syncSeq: x.seq, deleted: false } as TaskChange })),
        ].sort((a, b) => a.seq - b.seq);
        const page = all.slice(0, 3); const hasMore = all.length > page.length;
        return { tasks: page.flatMap((x) => ('task' in x ? [x.task] : [])), projects: page.flatMap((x) => ('project' in x ? [x.project] : [])), cursor: hasMore ? (page.at(-1)?.seq ?? cursor) : s.seq, hasMore };
      });
      if (!v) throw new SyncCursorExpiredError();
      return v;
    },
    update: ({ id, patch }, sig) => call(`save ${id}`, sig, () => { const x = ts.get(id); if (!x) throw new Error('no'); x.t = { ...x.t, ...patch, version: x.t.version + 1 }; x.seq = ++s.seq; notify(); return { task: x.t }; }),
    create: async () => { throw new Error('no'); },
    remove: async () => { throw new Error('no'); },
    createProject: (input, sig) => call(`save ${input.id}`, sig, () => { const p = { ...input, name: `${input.id}#0` } as Project; ps.set(p.id, { p, seq: ++s.seq, n: 0, born: Date.now(), renamed: [Date.now()] }); notify(); return { project: p, syncSeq: s.seq }; }),
    subscribe: (cb) => { signal = cb; if (s.sse) setTimeout(cb, s.lat); return () => { signal = undefined; }; },
    summaries: (sig) => call('agg', sig, () => ({ projects: [] })),
    insights: async () => EMPTY_INSIGHTS,
  };
  const data = createTaskServerCache('u1', transport, { gcTime: pick([400, 6000, 300_000]) });
  let openedAt = 0;
  data.projects.on('status:change', ({ status }) => { log('projects', status); if (status === 'loading') openedAt = Date.now(); if (status === 'ready') shown(); });
  const subs = new Map<string, () => void>();
  const watch = (k: string, c: { subscribeChanges(f: () => void): { unsubscribe(): void } }) => { if (!subs.has(k)) { const x = c.subscribeChanges(() => {}); subs.set(k, () => x.unsubscribe()); } };
  const running: { what: string; at: number; hook: boolean; only: boolean; clean: boolean; done: boolean }[] = [];
  const track = (what: string, p: Promise<unknown>, how: { hook?: boolean; only?: boolean } = {}) => {
    const x = { what, at: Date.now(), hook: !!how.hook, only: !!how.only, clean: s.fail === '' && !s.hang.startsWith('agg') && s.hang !== 'snap projects' && s.hang !== 'save' && s.lat === 20, done: false };
    running.push(x); const end = () => { x.done = true; };
    void p.then(end, end);
    return x;
  };
  const open = async (v: View) => { try { await data.preload(v); watch(scopeKey(v), data.taskView(v)); watch('projects', data.projectView()); return true; } catch { return false; } };
  const list = async () => { try { await data.preload({ kind: 'projects' }); watch('projects', data.projectView()); return true; } catch { return false; } };
  const name = (row: Row, before: number) => row.renamed.filter((at) => at < before).length - 1;
  const shown = () => {
      for (const x of ps.values()) {
        const got = data.projects.get(x.p.id);
        if (x.dead === undefined && x.born < openedAt && !got) flag('early', x.p.id);
        if (got && Number(got.name.split('#')[1]) < name(x, openedAt)) flag('old', `${got.name} ${name(x, openedAt)}`);
      }
  };
  const look = () => {
    const st = data.projects.status;
    if (st === 'ready') shown();
    if (st === 'loading' && s.inFlight === 0) flag('stuck', 'loading, 요청 없음');
    for (const x of running) if (!x.done && x.only && x.clean && Date.now() - x.at > 2_000) { flag('slow', x.what); x.clean = false; }
  };
  const go = async (ms: number) => { for (let left = ms; left > 0; left -= 25) { await vi.advanceTimersByTimeAsync(Math.min(25, left)); look(); } };
  const compare = (kinds: [Kind, Kind, Kind]) => {
    if (data.projects.status !== 'ready') return;
    const want = new Map(live().map((x) => [x.p.id, x.p.name]));
    const got = new Map([...data.projects.values()].map((p) => [p.id, p.name]));
    for (const [id, n] of want) if (!got.has(id)) flag(kinds[0], id); else if (got.get(id) !== n) flag(kinds[2], `${got.get(id)} ${n}`);
    for (const id of got.keys()) if (!want.has(id)) flag(kinds[1], id);
  };
  const dirty = () => { for (const x of running) x.clean = false; };
  let next = 3;
  for (let i = 0; i < steps; i++) {
    const op = r();
    if (op < 0.2) { const v = pick(VIEWS); log('OPEN', scopeKey(v)); track('open', open(v)); }
    else if (op < 0.27) { log('LIST'); track('list', list(), { only: true }); }
    else if (op < 0.32) { log('SUM'); track('sum', data.preloadSummaries(), { only: true }); }
    else if (op < 0.38) { log('HOOK'); const view = data.projectView(); if (view.status !== 'error') { watch('projects', view); track('hook', new Promise<void>((ok) => { const tick = () => (view.status === 'loading' || view.status === 'idle' ? setTimeout(tick, 50) : ok()); tick(); }), { hook: true }); } }
    else if (op < 0.5) { const k = pick([...subs.keys(), '']); log('CLOSE', k); subs.get(k)?.(); subs.delete(k); }
    else if (op < 0.54) { for (const stop of subs.values()) stop(); subs.clear(); log('LEAVE'); }
    else if (op < 0.58) { log('SAVE'); if (data.tasks.has('t1')) track('save', data.commands.setTaskStatus({ taskId: 't1', status: pick(['done', 'todo'] as const) }), { only: true }); }
    else if (op < 0.61) { const id = `p${next++}`; log('MAKE', id); track('make', data.commands.createProject({ id, name: id, color: 'blue' }), { only: true }); }
    else if (op < 0.66) { const id = `p${next++}`; log('R-NEW', id); ps.set(id, { p: { id, name: `${id}#0`, color: 'mint' }, seq: ++s.seq, n: 0, born: Date.now(), renamed: [Date.now()] }); notify(); }
    else if (op < 0.75) { const x = pick(live()); if (x) { x.n += 1; x.p = { ...x.p, name: `${x.p.id}#${x.n}` }; x.seq = ++s.seq; x.renamed.push(Date.now()); log('R-NAME', x.p.name); notify(); } }
    else if (op < 0.79) { const x = pick(live()); if (x && x.p.id !== 'p1') { x.dead = Date.now(); x.seq = ++s.seq; log('R-DEL', x.p.id); notify(); } }
    else if (op < 0.85) { dirty(); s.fail = pick(['', '', 'all', 'snap ["range', 'snap ["project"', 'snap projects', 'delta', 'snap']); log('FAIL', s.fail); }
    else if (op < 0.9) { dirty(); s.hang = pick(['', '', 'snap ["range', 'snap ["project"', 'snap ["task"', 'snap projects', 'delta', 'save']); log('HANG', s.hang); }
    else if (op < 0.94) { dirty(); s.lat = pick([20, 300]); log('LAT', s.lat); }
    else if (op < 0.96) { s.sse = !s.sse; if (s.sse) signal?.(); log('SSE', s.sse); }
    else if (op < 0.98) { await go(3_000); }
    else { const old = [...ps.values()].filter((x) => x.dead !== undefined); if (old.length) { s.pruned = Math.max(s.pruned, ...old.map((x) => x.seq)); for (const x of old) ps.delete(x.p.id); log('PRUNE', s.pruned); } }
    await go(pick([0, 0, 1, 5, 10, 25, 25, 100, 700]));
  }
  s.fail = ''; s.hang = ''; s.lat = 20; s.sse = true; signal?.();
  await go(100_000);
  for (const x of running) if (!x.done && x.hook) flag('hook', x.what);
  compare(['midMissing', 'midGhost', 'midStale']);
  for (const [k, work] of [['projects', list], ...VIEWS.map((v) => [scopeKey(v), () => open(v)])] as [string, () => Promise<boolean>][]) {
    let ok = false; void work().then((x) => { ok = x; }); await go(1_500);
    if (!ok) flag('shut', k);
  }
  await go(1_000);
  compare(['missing', 'ghost', 'stale']);
  for (const stop of subs.values()) stop();
  await data.dispose();
  return { bad, asked: s.asked };
}

it('무작위', async () => {
  vi.useFakeTimers();
  const rejected: string[] = [];
  process.on('unhandledRejection', (e) => rejected.push(String(e)));
  const from = Number(process.env.FROM ?? 0);
  const steps = Number(process.env.STEPS ?? 20);
  if (process.env.TRACE) { for (const seed of process.env.TRACE.split(',').map(Number)) { out(`== ${seed}`); await run(seed, steps, true); } return; }
  const started = hr();
  const total: Record<string, number> = { n: 0, asked: 0 };
  const eg: Record<string, string[]> = {};
  const until = Number(process.env.N ?? 1e9);
  for (let seed = from; seed < from + until && hr() - started < BigInt(process.env.BUDGET ?? 60) * 1_000_000_000n; seed++) {
    const { bad, asked } = await run(seed, steps);
    total.n = (total.n ?? 0) + 1; total.asked = (total.asked ?? 0) + asked;
    for (const [k, what] of bad) { total[k] = (total[k] ?? 0) + 1; eg[k] ??= []; if ((eg[k]?.length ?? 0) < 5) eg[k]?.push(`${seed}:${what}`); }
  }
  out(JSON.stringify(total)); out(JSON.stringify(eg)); out(`rejected ${rejected.length} ${rejected.slice(0, 3).join(' / ')}`);
  expect(total.n).toBeGreaterThan(0);
}, 1_500_000);
