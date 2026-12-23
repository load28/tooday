import { appendFileSync } from 'node:fs';
import type { Project, Task, TaskChange, TaskPatch, TaskRangeResponse, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';

const hr = process.hrtime.bigint.bind(process.hrtime);
const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/walk.txt', `${line}\n`);
const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const PROJECTS: Project[] = [{ id: 'p1', name: 'A', color: 'blue' }, { id: 'p2', name: 'B', color: 'mint' }];
type View = Exclude<TaskScope, { kind: 'projects' }>;
const W: View = { kind: 'range', from: '2026-09-14', to: '2026-09-20' };
const B: View = { kind: 'project', projectId: 'p1' };
const IN = '2026-09-16';
const OUT = '2026-08-01';
const FAR = '2026-10-10';
const base: Task = { id: 't1', projectId: 'p1', title: 'x', date: IN, startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
type Call = { kind: 'read' | 'save'; work: () => unknown; settle: (ok: unknown) => void; fail: (e: unknown) => void; served?: { value: unknown } | { error: unknown } };
const ALL = ['open', 'move1', 'far1', 'del1', 'move2', 'away2', 'del2', 'known1', 'known2', 'out1', 'make', 'rm1', 'serveR', 'answerR', 'failR', 'serveR2', 'answerR2', 'failR2', 'serveS', 'answerS', 'failS', 'pull', 'prune'] as const;
type Op = (typeof ALL)[number];
const OPS: readonly Op[] = process.env.OPS ? (process.env.OPS.split(',') as Op[]) : ALL;
type Start = 'plain' | 'missed' | 'ssr';

async function walk(start: Start, path: readonly Op[], trace = false, skip = false) {
  vi.setSystemTime(1_790_000_000_000);
  const s = { seq: 5, pruned: 0 };
  let signal = () => {};
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const rows = new Map<string, { task: Task; seq: number; dead: boolean }>([
    ['t1', { task: base, seq: 1, dead: false }],
    ['t2', { task: { ...base, id: 't2', date: OUT }, seq: 2, dead: false }],
  ]);
  const calls: Call[] = [];
  let clock = 0;
  const diedAt = new Map<string, number>();
  const sentAt = new Map<Call, number>();
  const early = new Map<string, Set<string>>([[scopeKey(W), new Set()], [scopeKey(B), new Set()]]);
  const saved = new Set<string>();
  let auto = false;
  const seen = new Map<string, Set<string>>();
  const busy = new Map<string, number>();
  const live = () => [...rows.values()].filter((x) => !x.dead).map((x) => x.task);
  const wrote = (id: string) => {
    const row = rows.get(id);
    for (const v of [W, B]) if (!row || row.dead || !matchesScope(row.task, v)) seen.get(scopeKey(v))?.delete(id);
  };
  const write = (id: string, patch: TaskPatch, dead = false) => {
    const row = rows.get(id);
    if (!row || row.dead) throw new Error('TASK_NOT_FOUND');
    rows.set(id, { task: { ...row.task, ...patch, version: row.task.version + 1 }, seq: ++s.seq, dead });
    if (dead) diedAt.set(id, clock);
    wrote(id); signal();
    return { task: (rows.get(id) as { task: Task }).task };
  };
  const call = <T,>(kind: Call['kind'], work: () => T): Promise<T> => {
    if (auto) return Promise.resolve().then(work);
    return new Promise<T>((ok, no) => { const c: Call = { kind, work, settle: ok as (x: unknown) => void, fail: no }; calls.push(c); sentAt.set(c, clock); });
  };
  const snapshot = (scope: TaskScope): TaskRangeResponse => ({ tasks: live().filter((t) => matchesScope(t, scope)), projects: PROJECTS, cursor: s.seq });
  const transport: TaskTransport = {
    snapshot: (scope) => call('read', () => snapshot(scope)),
    changes: ({ cursor }) => call('read', () => {
      if (cursor > 0 && cursor < s.pruned) throw new SyncCursorExpiredError();
      return { tasks: [...rows.values()].filter((x) => x.seq > cursor).map((x): TaskChange => ({ ...x.task, syncSeq: x.seq, deleted: x.dead })), projects: [], cursor: s.seq, hasMore: false };
    }),
    update: ({ id, patch }) => call('save', () => write(id, patch)),
    create: (input) => call('save', () => { const task = { ...base, ...input, version: 1 } as Task; rows.set(task.id, { task, seq: ++s.seq, dead: false }); signal(); return { task }; }),
    remove: (id) => call('save', () => { write(id, {}, true); return { id }; }),
    createProject: async () => { throw new Error('no'); },
    subscribe: (listener) => { signal = listener; return () => { signal = () => {}; }; },
    summaries: async () => ({ projects: [] }),
    insights: async () => EMPTY_INSIGHTS,
  };
  auto = true;
  const data = createTaskServerCache('u1', transport, {
    ...(start === 'ssr' ? { initial: { userId: 'u1', cursor: 5, tasks: [base], projects: PROJECTS, scopes: [{ kind: 'projects' as const }, W] } } : {}),
  });
  await data.preload(W); await flush(); await flush();
  const subs = new Map<string, () => void>();
  const watch = (v: View) => { const sub = data.taskView(v).subscribeChanges(() => {}); subs.set(scopeKey(v), () => sub.unsubscribe()); seen.set(scopeKey(v), new Set()); };
  watch(W);
  const open = async (v: View) => { try { await data.preload(v); if (!subs.has(scopeKey(v))) watch(v); return true; } catch { return false; } };
  if (start === 'missed') {
    auto = false;
    const opening = open(B);
    await flush();
    calls.shift()?.fail(new Error('503'));
    await opening;
    auto = true;
    s.seq = 6; rows.set('t2', { task: { ...base, id: 't2', date: OUT, version: 2 }, seq: 6, dead: false });
    await data.pull();
  }
  auto = false;
  const known = live().map((t) => structuredClone(t));
  const bad = new Set<string>();
  const look = (at: string) => {
    for (const v of [W, B]) {
      const k = scopeKey(v);
      const before = seen.get(k);
      if (!before || !subs.has(k)) continue;
      const shown = new Map([...data.taskView(v).values()].map((t) => [t.id, t.version]));
      const on = early.get(k) as Set<string>;
      for (const id of on) if (!busy.get(id)) { on.delete(id); if (saved.has(id) && !shown.has(id) && live().some((t) => t.id === id && matchesScope(t, v))) { bad.add('flicker'); if (trace) out(`  저장했는데 안 보임 ${id}@${k} ${at}`); } }
      for (const id of shown.keys()) if (busy.get(id)) on.add(id);
      for (const id of before) if (!shown.has(id) && !busy.get(id)) { bad.add('vanish'); before.delete(id); if (trace) out(`  사라짐 ${id}@${k} ${at}`); }
      for (const [id, version] of shown) if (!busy.get(id) && live().some((t) => t.id === id && t.version === version && matchesScope(t, v))) before.add(id);
    }
  };
  const act = (id: string, p: Promise<unknown>) => { busy.set(id, (busy.get(id) ?? 0) + 1); saved.delete(id); void p.then(() => saved.add(id), () => saved.delete(id)).finally(() => busy.set(id, (busy.get(id) ?? 1) - 1)); };
  const first = (kind: Call['kind'], served: boolean, nth = 0) => calls.filter((c) => c.kind === kind && !!c.served === served)[nth];
  const serve = (c: Call) => { try { c.served = { value: structuredClone(c.work()) }; } catch (error) { c.served = { error }; } };
  const answer = (c: Call) => { calls.splice(calls.indexOf(c), 1); const r = c.served; if (!r) return; if ('error' in r) c.fail(r.error); else c.settle(r.value); };
  const alive = (id: string) => rows.has(id) && !rows.get(id)?.dead;
  const used = new Set<Op>();
  const steps: Record<Op, () => boolean> = {
    open: () => { if (used.has('open') && (subs.has(scopeKey(B)) || calls.some((c) => c.kind === 'read'))) return false; void open(B); return true; },
    move1: () => alive('t1') && rows.get('t1')?.task.projectId === 'p1' && !!write('t1', { projectId: 'p2' }),
    far1: () => alive('t1') && rows.get('t1')?.task.date !== FAR && !!write('t1', { date: FAR }),
    del1: () => alive('t1') && !!write('t1', {}, true),
    move2: () => alive('t2') && !used.has('move2') && !!write('t2', { date: FAR }),
    away2: () => alive('t2') && rows.get('t2')?.task.projectId === 'p1' && !!write('t2', { projectId: 'p2' }),
    del2: () => alive('t2') && !!write('t2', {}, true),
    known1: () => { if (used.has('known1') && !skip) return false; act('t1', data.commands.setTaskStatus({ taskId: 't1', status: 'done', task: known[0] as Task })); return true; },
    out1: () => { if (used.has('out1') || !data.tasks.has('t1')) return false; act('t1', data.commands.moveTaskToDate({ taskId: 't1', date: OUT })); return true; },
    known2: () => { if (used.has('known2') && !skip) return false; act('t2', data.commands.moveTaskToDate({ taskId: 't2', date: IN, task: known[1] as Task })); return true; },
    make: () => { if (used.has('make')) return false; act('t3', data.commands.createTask({ id: 't3', title: 'n', projectId: 'p1', date: IN, startAt: '10:00', durationMin: 30 })); return true; },
    rm1: () => { if (used.has('rm1') || !data.tasks.has('t1')) return false; act('t1', data.commands.deleteTask({ taskId: 't1' })); return true; },
    serveR: () => { const c = first('read', false); if (!c) return false; serve(c); return true; },
    answerR: () => { const c = first('read', true); if (!c) return false; answer(c); return true; },
    serveR2: () => { const c = first('read', false, 1); if (!c) return false; serve(c); return true; },
    answerR2: () => { const c = first('read', true, 1); if (!c) return false; answer(c); return true; },
    failR2: () => { const c = calls.filter((x) => x.kind === 'read')[1]; if (!c) return false; calls.splice(calls.indexOf(c), 1); c.fail(new Error('503')); return true; },
    failR: () => { const c = calls.find((x) => x.kind === 'read'); if (!c) return false; calls.splice(calls.indexOf(c), 1); c.fail(new Error('503')); return true; },
    serveS: () => { const c = first('save', false); if (!c) return false; serve(c); return true; },
    answerS: () => { const c = first('save', true); if (!c) return false; answer(c); return true; },
    failS: () => { const c = calls.find((x) => x.kind === 'save'); if (!c) return false; calls.splice(calls.indexOf(c), 1); c.fail(new Error('503')); return true; },
    pull: () => { void data.pull().catch(() => {}); return true; },
    prune: () => {
      const oldest = Math.min(...calls.filter((c) => c.kind === 'save').map((c) => sentAt.get(c) ?? 0));
      const dead = [...rows].filter(([id, x]) => x.dead && (diedAt.get(id) ?? 0) < oldest);
      if (dead.length === 0) return false;
      s.pruned = Math.max(...dead.map(([, x]) => x.seq));
      for (const [id] of dead) rows.delete(id);
      return true;
    },
  };
  look('처음');
  let applied = 0;
  for (const op of path) {
    clock += 1;
    if (!steps[op]()) { if (skip) { applied += 1; continue; } break; }
    used.add(op); applied += 1;
    await flush(); await flush();
    if (trace) out(`${op} calls=${calls.map((c) => c.kind + (c.served ? '*' : '')).join()} W=${[...data.taskView(W).values()].map((t) => `${t.id}v${t.version}`)} B=${subs.has(scopeKey(B)) ? [...data.taskView(B).values()].map((t) => `${t.id}v${t.version}`) : '-'}`);
    look(op);
  }
  if (applied === path.length) {
    for (let i = 0; i < 80 && calls.length; i++) { const c = (process.env.LATE ? calls.find((x) => x.kind === 'read') ?? calls[0] : calls[0]) as Call; if (!c.served) serve(c); answer(c); await flush(); look('끝'); }
    auto = true;
    await flush(40_000); look('끝');
    if (!(await open(B))) bad.add('shut');
    await flush(40_000);
    for (const v of [W, B]) {
      const want = new Map(live().filter((t) => matchesScope(t, v)).map((t) => [t.id, t.version]));
      const got = new Map([...data.taskView(v).values()].map((t) => [t.id, t.version]));
      for (const [id, version] of got) { if (!rows.has(id) || rows.get(id)?.dead) bad.add('ghost'); else if (want.get(id) !== version) bad.add('stale'); }
      for (const id of want.keys()) if (!got.has(id)) bad.add('missing');
    }
    if (trace) out(`끝 W=${JSON.stringify([...data.taskView(W).values()])} B=${JSON.stringify([...data.taskView(B).values()])}`);
  }
  for (const c of calls.splice(0)) c.fail(new Error('끝'));
  for (const leave of subs.values()) leave();
  await data.dispose(); await flush(); vi.mocked(Math.random).mockRestore();
  return { applied, bad: [...bad] };
}

it('전수', async () => {
  vi.useFakeTimers();
  process.on('unhandledRejection', () => {});
  const started = hr();
  const budget = BigInt(process.env.BUDGET ?? 60) * 1_000_000_000n;
  if (process.env.PATHS) {
    for (const one of process.env.PATHS.split(' ')) { const [start, ops] = one.split(':'); out(`== ${one}`); out(JSON.stringify(await walk(start as Start, (ops ?? '').split(',') as Op[], true, true))); }
    return;
  }
  if (process.env.RAND) {
    let a = Number(process.env.RAND) >>> 0;
    const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const total: Record<string, number> = { n: 0 }; const eg: Record<string, string[]> = {};
    const pool: readonly Op[] = process.env.LATE ? [...OPS.filter((op) => op !== 'answerS' && op !== 'failS'), 'known1', 'known2', 'serveS', 'pull', 'serveR', 'answerR', 'answerR'] : OPS;
    while (hr() - started < budget) {
      const start = (['plain', 'missed', 'ssr'] as const)[Math.floor(r() * 3)] as Start;
      const path = Array.from({ length: 8 + Math.floor(r() * 17) }, () => pool[Math.floor(r() * pool.length)] as Op);
      const { bad } = await walk(start, path, false, true);
      total.n = (total.n ?? 0) + 1;
      for (const kind of bad) { total[kind] = (total[kind] ?? 0) + 1; eg[kind] ??= []; if ((eg[kind]?.length ?? 0) < 6) eg[kind]?.push(`${start}:${path.join()}`); }
    }
    out(`긴 무작위 ${JSON.stringify(total)} ${JSON.stringify(eg)}`);
    return;
  }
  const [part = 0, parts = 1] = (process.env.PART ?? '0/1').split('/').map(Number);
  for (const start of (process.env.STARTS ?? 'plain,missed,ssr').split(',') as Start[]) {
    const total: Record<string, number> = { n: 0 };
    const eg: Record<string, string[]> = {};
    let level: Op[][] = OPS.map((op) => [op]);
    let depth = 0; let cut = false;
    while (depth < Number(process.env.DEPTH ?? 5) && !cut) {
      depth += 1;
      const next: Op[][] = [];
      for (const path of level) {
        if (hr() - started > budget) { cut = true; break; }
        const { applied, bad } = await walk(start, path);
        if (applied < path.length) continue;
        total.n = (total.n ?? 0) + 1;
        for (const kind of bad) { total[kind] = (total[kind] ?? 0) + 1; eg[kind] ??= []; if ((eg[kind]?.length ?? 0) < 4) eg[kind]?.push(path.join()); }
        for (const op of OPS) next.push([...path, op]);
      }
      if (!cut) out(`${start} 길이 ${depth}까지 ${JSON.stringify(total)}`);
      level = depth === 1 ? next.filter((_, i) => i % parts === part) : next;
    }
    out(`${start} ${cut ? '중단' : '끝'} ${JSON.stringify(total)} ${JSON.stringify(eg)}`);
  }
  expect(1).toBe(1);
}, 1_500_000);
