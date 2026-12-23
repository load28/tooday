import { appendFileSync } from 'node:fs';
import type { Task, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { InMemoryProjectStore, InMemorySyncCounter, InMemoryTaskStore, InMemoryTaskSyncReader, InMemoryTombstonePruner } from '../../../../bff/src/modules/task/adapters/memory';
import { createUserTurns } from '../../../../bff/src/platform/user-turns';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';

/** 폭풍: 화면을 계속 여닫고, 다른 기기의 변경이 끊임없이 오고, 요청마다 가는 시간과 오는 시간이 다르다. 읽기는 실제 BFF의 차례 줄을 지난다. */
const hr = process.hrtime.bigint.bind(process.hrtime);
const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/tm.txt', `${line}\n`);
type View = Exclude<TaskScope, { kind: 'projects' }>;
const IN = '2026-09-16', NEXT = '2026-09-23', FAR = '2026-12-01';
const VIEWS: View[] = [
  { kind: 'range', from: '2026-09-14', to: '2026-09-20' }, { kind: 'range', from: '2026-09-16', to: '2026-09-27' },
  { kind: 'project', projectId: 'p1' }, { kind: 'project', projectId: 'p2' }, { kind: 'project', projectId: 'p3' },
  ...['t1', 't2', 't3', 't4', 't5'].map((id) => ({ kind: 'task' as const, id })),
];
const U = 'u1';
function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
async function storm(seed: number) {
  const t0 = 1_790_000_000_000; vi.setSystemTime(t0);
  const r = rng(seed), pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
  vi.spyOn(Math, 'random').mockImplementation(rng(seed ^ 0x5bd1e995));
  const counter = new InMemorySyncCounter(), projects = new InMemoryProjectStore(counter), tasks = new InMemoryTaskStore(counter);
  const reader = new InMemoryTaskSyncReader(tasks, projects), pruner = new InMemoryTombstonePruner(tasks, projects);
  const turns = createUserTurns({ concurrency: 2, maxWaitMs: 10_000 });
  const page = pick([5, 20, 200]), most = pick([80, 400, 1500]), query = pick([5, 50, 300]), fails = pick([0, 0, 0.05]), stall = pick([0, 0, 0.02]);
  const s = { reads: 0, deltas: 0, snaps: 0, expired: 0, busy503: 0, storm: true, lastRead: 0 };
  const live = new Map<string, Task>(); const wroteAt = new Map<string, number>();
  const nap = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
  let signal: (() => void) | undefined;
  const wrote = (t: Task | { id: string }, dead = false) => { if (dead) live.delete(t.id); else live.set(t.id, t as Task); wroteAt.set(t.id, Date.now()); const wait = r() * most; setTimeout(() => signal?.(), wait); };
  async function net<T>(kind: 'read' | 'save', work: () => Promise<T>, sig: AbortSignal): Promise<T> {
    if (kind === 'read') { s.reads += 1; s.lastRead = Date.now(); }
    const gone = new Promise<never>((_, no) => sig.addEventListener('abort', () => no(sig.reason), { once: true })); gone.catch(() => {});
    const go = async () => {
      if (s.storm && r() < stall) { await nap(30_000); throw new Error('시간 제한'); }
      await nap(r() * most);
      if (s.storm && r() < fails) throw new Error('끊김');
      const run = async () => { await nap(query * (0.5 + r())); const v = structuredClone(await work()); return v; };
      let v: T; try { v = await (kind === 'read' ? turns.run(U, run) : run()); } catch (e) { if ((e as { code?: string }).code === 'SERVER_BUSY') s.busy503 += 1; throw e; }
      await nap(r() * most);
      return v;
    };
    return Promise.race([go(), gone]);
  }
  const PIDS = ['p1', 'p1', 'p2', 'p3', null], DATES = [IN, IN, NEXT, FAR];
  const transport: TaskTransport = {
    snapshot: (scope, sig) => { s.snaps += 1; return net('read', () => reader.snapshot({ userId: U, scope }), sig); },
    changes: ({ cursor, limit }, sig) => { s.deltas += 1; return net('read', async () => { try { return await reader.changes({ userId: U, cursor, limit: Math.min(limit ?? page, page) }); } catch (e) { if ((e as { code?: string }).code === 'SYNC_CURSOR_EXPIRED') { s.expired += 1; throw new SyncCursorExpiredError(); } throw e; } }, sig); },
    update: ({ id, patch }, sig) => net('save', async () => { const task = await tasks.update({ userId: U, id, patch }); wrote(task); return { task }; }, sig),
    create: (input, sig) => net('save', async () => { const task = await tasks.create({ userId: U, startAt: '09:00', durationMin: 30, ...input } as never); wrote(task); return { task }; }, sig),
    remove: (id, sig) => net('save', async () => { await tasks.remove({ userId: U, id }); wrote({ id }, true); return { id }; }, sig),
    createProject: async () => { throw new Error('no'); },
    subscribe: (cb) => { signal = cb; return () => { signal = undefined; }; },
    summaries: async () => ({ projects: [] }), insights: async () => EMPTY_INSIGHTS,
  };
  for (const id of ['p1', 'p2', 'p3']) await projects.create({ userId: U, id, name: id, color: 'blue' });
  let made = 1;
  const make = async () => { const id = `t${made++}`; wrote(await tasks.create({ userId: U, id, title: 'x', projectId: pick(PIDS), date: pick(DATES), startAt: '09:00', durationMin: 30 })); };
  for (let i = 0; i < 6; i++) await make();
  const data = createTaskServerCache(U, transport, {});
  const mounted = new Map<string, { view: View; leave(): void }>(); const opening = new Map<string, number>(); const opens: number[] = []; let refused = 0;
  const open = async (v: View) => { const k = scopeKey(v); if (mounted.has(k) || opening.has(k)) return; const at = Date.now(); opening.set(k, at); try { await data.preload(v); opens.push(Date.now() - at); const sub = data.taskView(v).subscribeChanges(() => {}); mounted.set(k, { view: v, leave: () => sub.unsubscribe() }); } catch { refused += 1; } finally { opening.delete(k); } };
  void open(VIEWS[0] as View);
  const own = new Set<string>(); let maxLag = 0, sumLag = 0, looks = 0;
  const wrong = (only?: string) => { const xs: string[] = []; for (const { view } of mounted.values()) { if (only && scopeKey(view) !== only) continue; const want = new Map([...live.values()].filter((t) => matchesScope(t, view)).map((t) => [t.id, t.version])); const got = new Map([...data.taskView(view).values()].map((t) => [t.id, (t as Task).version])); for (const id of new Set([...want.keys(), ...got.keys()])) if (want.get(id) !== got.get(id)) xs.push(id); } return xs; };
  // 옛것이 보인 지 얼마나 됐나: 틀린 업무가 처음 틀리기 시작한 때부터
  const wrongSince = new Map<string, number>();
  const rate = pick([60, 200, 800]), hop = pick([100, 400, 1500]);
  let nextWrite = 0, nextHop = 0, nextPrune = 10_000 + r() * 20_000, stormEnd = 40_000;
  while (Date.now() - t0 < stormEnd) {
    const now = Date.now() - t0;
    if (now >= nextWrite) { nextWrite = now + rate * (0.3 + 1.4 * r()); const t = pick([...live.values()]); const x = r(); if (!t || (x < 0.2 && live.size < 30)) await make(); else if (x < 0.3) { await tasks.remove({ userId: U, id: t.id }); wrote({ id: t.id }, true); } else wrote(await tasks.update({ userId: U, id: t.id, patch: pick([{ title: `${now}` }, { date: pick(DATES) }, { projectId: pick(PIDS) }]) })); }
    if (now >= nextHop) { nextHop = now + hop * (0.3 + 1.4 * r()); if (r() < 0.55) void open(pick(VIEWS)); else { const k = pick([...mounted.keys()]); if (k && k !== scopeKey(VIEWS[0] as View)) { mounted.get(k)?.leave(); mounted.delete(k); } } if (r() < 0.2) { const t = pick([...data.tasks.values()]) as Task | undefined; if (t) void data.commands.setTaskStatus({ taskId: t.id, status: 'done' }).catch(() => {}); } if (r() < 0.04) await vi.advanceTimersByTimeAsync(0); }
    if (now >= nextPrune && process.env.PRUNE) { nextPrune = now + 10_000; await pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 1), limit: 1000 }); }
    await vi.advanceTimersByTimeAsync(20);
    const off = new Set(wrong(scopeKey(VIEWS[0] as View))); for (const id of wrongSince.keys()) if (!off.has(id)) wrongSince.delete(id); for (const id of off) if (!wrongSince.has(id)) wrongSince.set(id, Date.now());
    if (!mounted.has(scopeKey(VIEWS[0] as View))) continue;
    const lag = Math.max(0, ...[...wrongSince.values()].map((at) => Date.now() - at)); maxLag = Math.max(maxLag, lag); sumLag += lag; looks += 1;
  }
  s.storm = false; const readsIn = s.reads; const calm = Date.now(); signal?.();
  let settled = -1;
  while (Date.now() - calm < 90_000) { await vi.advanceTimersByTimeAsync(100); if (wrong().length === 0 && opening.size === 0) { if (settled < 0) settled = Date.now() - calm; } else settled = -1; if (settled >= 0 && Date.now() - calm > settled + 5000) break; }
  await vi.advanceTimersByTimeAsync(60_000); const last = s.lastRead - calm; const readsAt = s.reads; await vi.advanceTimersByTimeAsync(120_000);
  const bad = [...(settled < 0 || wrong().length ? ['wrong'] : []), ...(s.reads !== readsAt ? ['restless'] : [])];
  if (bad.length && process.env.TRACE) out(JSON.stringify({ seed, bad, wrong: wrong(), s, page, most, query, fails, stall }));
  for (const m of mounted.values()) m.leave(); await data.dispose(); await vi.advanceTimersByTimeAsync(31_000); vi.mocked(Math.random).mockRestore();
  return { bad, reads: readsIn, after: s.reads - readsIn, last, deltas: s.deltas, snaps: s.snaps, expired: s.expired, busy: s.busy503, refused, settled, maxLag, lag: sumLag / looks, open: opens.reduce((a, b) => a + b, 0) / Math.max(1, opens.length), openMax: Math.max(0, ...opens), opens: opens.length };
}
it('폭풍', async () => {
  vi.useFakeTimers(); let rejected = 0; process.on('unhandledRejection', () => { rejected += 1; });
  const from = Number(process.env.FROM ?? 1), n = Number(process.env.N ?? 1e9), started = hr(); const all: Awaited<ReturnType<typeof storm>>[] = []; const eg: string[] = [];
  for (let seed = from; seed < from + n && hr() - started < BigInt(process.env.BUDGET ?? 60) * 1_000_000_000n; seed++) { const x = await storm(seed); all.push(x); if (x.bad.length && eg.length < 5) eg.push(`${seed}:${x.bad}`); }
  const sum = (k: 'reads' | 'after' | 'deltas' | 'snaps' | 'expired' | 'busy' | 'refused' | 'opens') => all.reduce((a, x) => a + x[k], 0); const q = (k: 'settled' | 'maxLag' | 'open' | 'openMax' | 'lag' | 'last', p: number) => Math.round(all.map((x) => x[k]).sort((a, b) => a - b)[Math.min(all.length - 1, Math.floor(all.length * p))] ?? 0);
  out(JSON.stringify({ n: all.length, bad: all.filter((x) => x.bad.length).length, eg, reads: sum('reads'), after: sum('after'), deltas: sum('deltas'), snaps: sum('snaps'), expired: sum('expired'), busy503: sum('busy'), refused: sum('refused'), opens: sum('opens'), openAvg50: q('open', 0.5), openMax50: q('openMax', 0.5), openMax99: q('openMax', 0.99), lag50: q('lag', 0.5), lag99: q('lag', 0.99), maxLag50: q('maxLag', 0.5), maxLag99: q('maxLag', 0.99), settled50: q('settled', 0.5), settled99: q('settled', 0.99), settledMax: q('settled', 1), lastReadMax: q('last', 1), rejected }));
  expect(all.length).toBeGreaterThan(0);
}, 1_500_000);
