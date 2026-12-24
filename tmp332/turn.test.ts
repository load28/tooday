import { appendFileSync } from 'node:fs';
import type { Project, ProjectChange, Task, TaskChange, TaskPatch, TaskScope } from '@tooday/shared';
import { QueryObserver } from '@tanstack/react-query';
import { it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import * as newPorts from '@/entities/task/ports';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import * as newCache from '@/entities/task/server-cache';
import * as oldPorts from '@/entities/task-main/ports';
import * as oldCache from '@/entities/task-main/server-cache';

const NEW = { ...newPorts, ...newCache };
const OLD = { ...oldPorts, ...oldCache } as unknown as typeof NEW;
const hr = process.hrtime.bigint.bind(process.hrtime);
const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/out.txt', `${line}\n`);
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const T0 = new Date('2026-09-16T00:00:00Z').getTime();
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
const DATES = ['2026-09-16', '2026-09-23', '2026-08-01'];
type View = Exclude<TaskScope, { kind: 'projects' }>;
const VIEWS: View[] = [
  { kind: 'range', from: '2026-09-14', to: '2026-09-20' },
  { kind: 'range', from: '2026-09-21', to: '2026-09-27' },
  { kind: 'project', projectId: 'p1' },
  { kind: 'project', projectId: 'p2' },
  { kind: 'task', id: 't1' },
];
const RETENTION = 10 * 60_000;
let turn = 0;
const count: Record<string, number> = {};
const hit = (k: string) => { count[k] = (count[k] ?? 0) + 1; };

async function run(mod: typeof NEW, seed: number, steps: number): Promise<string[]> {
  vi.setSystemTime(T0);
  const lines: string[] = [];
  turn = 0;
  const log = (...xs: unknown[]) => lines.push(`${Date.now() - T0} ${turn} ${xs.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`);
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  vi.spyOn(Math, 'random').mockImplementation(rng(seed ^ 0x5bd1e995));
  const stuck = seed % 2 === 1;
  const hydrated = seed % 4 >= 2;
  const vary = seed % 8 >= 4;
  const realtime = seed % 11 !== 0;
  const gcTime = seed % 3 === 0 ? 2_000 : undefined;
  const s = { seq: 5, pruned: 0, mode: 'ok', lat: 20, sse: true };
  const tasks = new Map<string, { task: Task; seq: number; gone?: number }>();
  const projects = new Map<string, { project: Project; seq: number; gone?: number }>();
  for (const [i, id] of ['p1', 'p2'].entries()) projects.set(id, { project: { id, name: id, color: 'blue' }, seq: i + 1 });
  const pid = () => pick(['p1', 'p2', null]);
  for (let i = 1; i <= 5; i++) tasks.set(`t${i}`, { task: { id: `t${i}`, projectId: pid(), title: 'x', date: pick(DATES), startAt: '09:00', durationMin: 30, status: 'todo', version: 1 }, seq: i });
  let signal: (() => void) | undefined;
  const notify = () => { if (s.sse) setTimeout(() => signal?.(), s.lat / 2); };
  const live = () => [...tasks.values()].filter((x) => x.gone === undefined).map((x) => x.task);
  const liveProjects = () => [...projects.values()].filter((x) => x.gone === undefined).map((x) => x.project);
  const write = (id: string, patch: TaskPatch, del = false) => {
    const row = tasks.get(id);
    if (!row || row.gone !== undefined) throw new Error('TASK_NOT_FOUND');
    row.task = { ...row.task, ...patch, version: row.task.version + 1 };
    row.seq = ++s.seq;
    if (del) row.gone = Date.now();
    notify();
    return row.task;
  };
  const make = (id: string, t: Partial<Task>) => {
    const task: Task = { id, projectId: null, title: 'n', date: DATES[0] as string, startAt: '10:00', durationMin: 30, status: 'todo', version: 1, ...t };
    tasks.set(id, { task, seq: ++s.seq });
    notify();
    return task;
  };
  const wait = (ms: number, sig: AbortSignal) =>
    new Promise<void>((ok, no) => {
      if (sig.aborted) return no(sig.reason);
      const h = setTimeout(ok, ms);
      sig.addEventListener('abort', () => { clearTimeout(h); no(sig.reason); }, { once: true });
    });
  const leg = () => (vary ? pick([1, 10, 150, 1000, 4000]) : s.lat / 2 + Math.floor(r() * 3) * 7);
  async function call<T>(kind: string, name: string, sig: AbortSignal, work: () => T): Promise<T> {
    log('ask', name);
    hit(kind);
    await wait(leg(), sig);
    if (s.mode === 'all' || (s.mode === 'reads' && kind !== 'save') || s.mode === kind) { log('fail', name); throw new Error('503'); }
    if (s.mode === 'account' && kind === 'delta') { hit('account'); throw new mod.AccountChangedError(); }
    const value = structuredClone(work());
    if (stuck && kind === 'save' && r() < 0.5) {
      hit('stuck');
      await wait(3_000 + r() * 26_000, sig);
      if (r() < 0.4) throw new Error('timeout');
    }
    await wait(leg(), sig);
    log('answer', name);
    return value;
  }
  const transport: newPorts.TaskTransport = {
    snapshot: (scope, sig) => call('snap', `snap ${scopeKey(scope)}`, sig, () => ({ tasks: live().filter((t) => matchesScope(t, scope)), projects: liveProjects(), cursor: s.seq })),
    changes: ({ cursor, limit }, sig) =>
      call('delta', `delta ${cursor} ${limit}`, sig, () => {
        if (cursor > 0 && cursor < s.pruned) return null;
        const all = [
          ...[...tasks.values()].map((x) => ({ seq: x.seq, task: { ...x.task, syncSeq: x.seq, deleted: x.gone !== undefined } as TaskChange })),
          ...[...projects.values()].map((x) => ({ seq: x.seq, project: { ...x.project, syncSeq: x.seq, deleted: x.gone !== undefined } as ProjectChange })),
        ].filter((x) => x.seq > cursor).sort((a, b) => a.seq - b.seq);
        const page = all.slice(0, 3);
        const hasMore = all.length > page.length;
        return {
          tasks: page.flatMap((x) => ('task' in x ? [x.task] : [])),
          projects: page.flatMap((x) => ('project' in x ? [x.project] : [])),
          cursor: hasMore ? (page.at(-1)?.seq ?? cursor) : s.seq,
          hasMore,
        };
      }).then((v) => {
        if (v) return v;
        hit('expired');
        throw new mod.SyncCursorExpiredError();
      }),
    update: ({ id, patch }, sig) => call('save', `save ${id} ${JSON.stringify(patch)}`, sig, () => ({ task: write(id, patch) })),
    create: (input, sig) => call('save', `create ${input.id}`, sig, () => ({ task: make(input.id, { ...input }) })),
    remove: (id, sig) => call('save', `remove ${id}`, sig, () => { write(id, {}, true); return { id }; }),
    createProject: (input, sig) => call('save', `create-project ${input.id}`, sig, () => {
      const project = { id: input.id, name: input.name, color: input.color } as Project;
      projects.set(input.id, { project, seq: ++s.seq });
      notify();
      return { project, syncSeq: s.seq };
    }),
    subscribe: (cb) => {
      log('subscribe');
      signal = cb;
      if (s.sse) setTimeout(cb, s.lat);
      return () => { log('unsubscribe'); if (signal === cb) signal = undefined; };
    },
    summaries: (sig) => call('sum', 'summaries', sig, () => ({ projects: liveProjects().map((p) => ({ ...p, total: live().filter((t) => t.projectId === p.id).length, done: live().filter((t) => t.projectId === p.id && t.status === 'done').length })) }) as never),
    insights: (input, sig) => call('insights', `insights ${JSON.stringify(input)}`, sig, () => EMPTY_INSIGHTS),
  };
  const v0 = VIEWS[0] as View;
  const initial = !hydrated
    ? undefined
    : seed % 5 === 0
      ? { userId: 'u1', cursor: null, tasks: [], projects: [], scopes: [] }
      : { userId: 'u1', cursor: s.seq, tasks: structuredClone(live().filter((t) => matchesScope(t, v0))), projects: structuredClone(liveProjects()), scopes: [{ kind: 'projects' as const }, v0] };
  const data = mod.createTaskServerCache('u1', transport, { initial, realtime, gcTime });
  const leaves = new Map<string, () => void>();
  let last = '';
  const look = () => {
    const now = JSON.stringify([
      [...data.tasks.values()],
      [...data.projects.values()],
      VIEWS.map((v) => (leaves.has(scopeKey(v)) ? [data.taskView(v).status, [...data.taskView(v).values()]] : null)),
      leaves.has('projects') ? [...data.projectView().values()] : null,
      leaves.has('sum') ? [...data.summaryView().values()] : null,
      String(data.syncError.get()),
      [...data.reportedVersions.get()],
      data.dehydrate(),
      data.tasks.status,
      data.projects.status,
    ]);
    if (now !== last) log('SCREEN', now);
    last = now;
  };
  const watch = (name: string, c: { subscribeChanges(cb: (changes: readonly unknown[]) => void): { unsubscribe(): void } }) => {
    const sub = c.subscribeChanges((changes) => log('CHANGE', name, changes.map((x) => { const y = x as { type: string; key: unknown; value: unknown }; return [y.type, y.key, y.value]; })));
    leaves.set(name, () => sub.unsubscribe());
  };
  const pending = new Set<Promise<unknown>>();
  const follow = (name: string, p: Promise<unknown>, then?: () => void) => {
    const q = p.then(() => { log('done', name); then?.(); }, (e) => { log('failed', name, String(e)); });
    pending.add(q);
    void q.finally(() => pending.delete(q));
  };
  const open = (v: View) => follow(`open ${scopeKey(v)}`, data.preload(v), () => { if (!leaves.has(scopeKey(v))) watch(scopeKey(v), data.taskView(v)); });
  const advance = async (ms: number) => { for (let left = ms; left >= 0; left -= 40) { await tick(Math.min(40, left)); look(); } };
  if (seed % 7 !== 0) { open(v0); await advance(2_000); }
  let known: Task[] = structuredClone(live());
  let next = 6;
  let disposed = false;
  const endAt = seed % 6 === 0 ? Math.floor(r() * steps) : steps;
  for (let i = 0; i < endAt; i++) {
    const op = r();
    const patch = (): TaskPatch => pick([{ status: 'done' as const }, { status: 'todo' as const }, { date: pick(DATES) }, { projectId: pid() }]);
    const shown = [...data.tasks.values()] as Task[];
    if (op < 0.2) open(pick(VIEWS));
    else if (op < 0.23) follow('open projects', data.preload({ kind: 'projects' }), () => { if (!leaves.has('projects')) watch('projects', data.projectView()); });
    else if (op < 0.26) follow('open sum', data.preloadSummaries(), () => { if (!leaves.has('sum')) watch('sum', data.summaryView()); });
    else if (op < 0.28) { if (!leaves.has('insights')) { const o = new QueryObserver(data.insights.client, data.insights.options({ today: '2026-09-16', days: 28 })); leaves.set('insights', o.subscribe(() => {})); } }
    else if (op < 0.36) { const k = pick([...leaves.keys(), '']); log('leave', k); leaves.get(k)?.(); leaves.delete(k); }
    else if (op < 0.44) { const t = pick(shown); if (t) { const p = patch(); follow(`act ${t.id}`, p.status ? data.commands.setTaskStatus({ taskId: t.id, status: p.status }) : p.date ? data.commands.moveTaskToDate({ taskId: t.id, date: p.date }) : data.commands.moveTaskToProject({ taskId: t.id, projectId: p.projectId ?? null })); } }
    else if (op < 0.49) { const t = pick(known); if (t) follow(`act-known ${t.id}`, data.commands.moveTaskToDate({ taskId: t.id, date: pick(DATES), task: t })); }
    else if (op < 0.52) { const id = `t${next++}`; follow(`create ${id}`, data.commands.createTask({ id, title: 'n', projectId: pid(), date: pick(DATES), startAt: '10:00', durationMin: 30 })); }
    else if (op < 0.54) { const id = `q${next++}`; follow(`create ${id}`, data.commands.createProject({ id, name: id, color: 'mint' })); }
    else if (op < 0.57) { const t = pick(shown); if (t) follow(`delete ${t.id}`, data.commands.deleteTask({ taskId: t.id })); }
    else if (op < 0.65) { const t = pick(live()); if (t) write(t.id, patch()); }
    else if (op < 0.69) { const t = pick(live()); if (t) write(t.id, {}, true); }
    else if (op < 0.71) make(`t${next++}`, { projectId: pid(), date: pick(DATES) });
    else if (op < 0.74) {
      const x = pick([...projects.values()].filter((p) => p.gone === undefined));
      const kind = r();
      if (kind < 0.4 || !x) { const id = `r${next++}`; projects.set(id, { project: { id, name: id, color: 'blue' }, seq: ++s.seq }); }
      else if (kind < 0.7) { x.project = { ...x.project, name: `${x.project.name}+` }; x.seq = ++s.seq; }
      else if (!['p1', 'p2'].includes(x.project.id)) { x.gone = Date.now(); x.seq = ++s.seq; }
      notify();
    } else if (op < 0.76) known = structuredClone(live());
    else if (op < 0.78) follow('pull', data.pull());
    else if (op < 0.84) { s.mode = pick(['ok', 'ok', 'ok', 'reads', 'snap', 'delta', 'all', 'account']); }
    else if (op < 0.89) s.lat = pick([2, 20, 300, 2000]);
    else if (op < 0.93) { s.sse = !s.sse; if (s.sse) signal?.(); }
    else {
      await tick(pick([RETENTION, 6 * 60_000]));
      const old = [...tasks.values(), ...projects.values()].filter((x) => x.gone !== undefined && x.gone < Date.now() - RETENTION + 60_000);
      s.pruned = Math.max(s.pruned, ...old.map((x) => x.seq));
      for (const [id, x] of tasks) if (old.includes(x)) tasks.delete(id);
      for (const [id, x] of projects) if (old.includes(x)) projects.delete(id);
    }
    await advance(pick([0, 0, 3, 11, 40, 200, 700, 4000]));
  }
  if (endAt === steps) {
    s.mode = 'ok'; s.lat = 20; s.sse = true; signal?.();
    await advance(400);
    await tick(120_000);
    look();
    for (const v of VIEWS) open(v);
    await tick(30_000);
    look();
  } else hit('cut');
  log('dispose');
  const ended = data.dispose().then(() => { disposed = true; log('disposed'); });
  await tick(60_000);
  await ended;
  follow('open after end', data.preload(v0));
  follow('act after end', data.commands.createTask({ id: 'late', title: 'n', projectId: null, date: DATES[0] as string, startAt: '10:00', durationMin: 30 }));
  await tick(400_000);
  log('left', pending.size, disposed);
  vi.clearAllTimers();
  return lines;
}

const outcome = (line: string) => /^\d+ \d+ (done|failed) /.test(line);
const settled = (lines: string[]) => [...lines.filter((l) => !outcome(l)), ...lines.filter(outcome).sort()];
const firstGap = (a: string[], b: string[]) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => i).find((i) => a[i] !== b[i]);

it('비교', async () => {
  vi.useFakeTimers();
  const fake = globalThis.setTimeout;
  globalThis.setTimeout = ((f: (...xs: unknown[]) => void, ms?: number, ...xs: unknown[]) => fake(() => { turn += 1; f(...xs); }, ms)) as unknown as typeof setTimeout;
  const rejected: string[] = [];
  process.on('unhandledRejection', (e) => rejected.push(String(e)));
  const from = Number(process.env.FROM ?? 0);
  const base = process.env.SELF ? OLD : NEW;
  const started = hr();
  let n = 0;
  let same = 0;
  let order = 0;
  let written = 0;
  const differ: string[] = [];
  let onlyEnds = 0;
  const swaps: Record<string, number> = {};
  for (let seed = from; n < Number(process.env.N ?? 1e9) && hr() - started < BigInt(process.env.BUDGET ?? 60) * 1_000_000_000n; seed++) {
    let a: string[] = [];
    let b: string[] = [];
    rejected.length = 0;
    a = await run(OLD, seed, 25);
    a.push(...rejected.map((x) => `rejected ${x}`));
    rejected.length = 0;
    try { b = await run(base, seed, 25); } catch (e) { b = [`THROW ${String(e)}`]; }
    b.push(...rejected.map((x) => `rejected ${x}`));
    n += 1;
    written += a.length;
    if (firstGap(a, b) === undefined) { same += 1; continue; }
    const [x, y] = [a, b];
    a = settled(a);
    b = settled(b);
    const at = firstGap(a, b);
    if (at === undefined) {
      order += 1;
      const kindOf = (l: string) => { const [, , w = '', n = ''] = l.split(' '); return outcome(l) ? `${w}:${n}` : `*${w}`; };
      const swapped = new Set<string>();
      const used = new Map<string, number>();
      const pos = new Map<string, number>();
      const tag = (l: string, m: Map<string, number>) => { const i = m.get(l) ?? 0; m.set(l, i + 1); return `${l}#${i}`; };
      y.forEach((l, i) => { pos.set(tag(l, used), i); });
      const again = new Map<string, number>();
      const where = x.map((l) => pos.get(tag(l, again)) as number);
      for (let i = 0; i < x.length; i++) for (let j = i + 1; j < Math.min(x.length, i + 40); j++) if ((where[i] as number) > (where[j] as number)) {
        const [p, q] = [x[i] as string, x[j] as string];
        swapped.add(`${kindOf(p)} -> ${kindOf(q)}${p.split(' ')[1] === q.split(' ')[1] ? '' : ' OTHER-TURN'}`);
      }
      for (const z of swapped) swaps[z] = (swaps[z] ?? 0) + 1;
      if ([...swapped].every((z) => !z.includes('*'))) onlyEnds += 1;
      continue;
    }
    if (differ.length < 3) differ.push(`${seed}@${at} OLD ${(a[at] ?? '-').slice(0, 260)} NEW ${(b[at] ?? '-').slice(0, 260)}`);
    if (process.env.FIRST) break;
  }
  out(`n=${n} same=${same + order} order=${order} lines=${written} ${JSON.stringify(count)}`);
  for (const d of differ) out(`  ${d}`);
  out(`끝끼리만=${onlyEnds} SWAPS ${JSON.stringify(swaps)}`);
}, 1_500_000);
