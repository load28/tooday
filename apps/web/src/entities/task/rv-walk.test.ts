import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import type { SyncChangesResponse, Task, TaskRangeResponse, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache as createNew } from '@/entities/task/server-cache';
import { createTaskServerCache as createOld } from '@/entities/task/server-cache-old';

type Create = typeof createNew;
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const other = { kind: 'range', from: '2026-09-21', to: '2026-09-27' } as const satisfies TaskScope;
const row = (n: number): Task => ({
  id: `t${n % 3}`, projectId: null, title: `v${n}`, date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: n,
});
const EVENTS = ['signal', 'pull', 'ok', 'more', 'fail', 'expire', 'half', 'long', 'close', 'closeTasks', 'open', 'load', 'loaded', 'relogin', 'hide'] as const;
type Event = (typeof EVENTS)[number];
const STARTS: Event[][] = [[], ['ok'], ['fail'], ['ok', 'signal', 'fail', 'long', 'fail']];

async function run(create: Create, events: readonly Event[], flushes: readonly boolean[]) {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const calls: string[] = [];
  const errors: string[] = [];
  const states: string[] = [];
  const began = Date.now();
  let step = -1;
  let seq = 1;
  let sessions = 0;
  let holdNext = false;
  let hidden = false;
  const note = (line: string) => void calls.push(`${step}@${Date.now() - began} ${line}`);
  type Pending = { ok(value: SyncChangesResponse): void; no(reason: unknown): void };
  const deltas: Pending[] = [];
  const snapshots: Array<() => void> = [];
  const listeners = new Set<() => void>();
  const transportOf = (who: number): TaskTransport => {
    const unused = async (): Promise<never> => { throw new Error('unused'); };
    return {
      snapshot: (scope) => {
        note(`u${who} snapshot ${JSON.stringify(scope)}`);
        const value = (): TaskRangeResponse => ({ tasks: scope.kind === 'range' && scope.from === week.from ? [row(seq)] : [], projects: [], cursor: seq });
        if (!holdNext) return Promise.resolve(value());
        holdNext = false;
        return new Promise((resolve) => snapshots.push(() => resolve(value())));
      },
      changes: (request) => {
        note(`u${who} changes ${JSON.stringify(request)}`);
        return new Promise((ok, no) => deltas.push({ ok, no }));
      },
      subscribe: (listener) => {
        note(`u${who} subscribe`);
        listeners.add(listener);
        return () => { note(`u${who} unsubscribe`); listeners.delete(listener); };
      },
      summaries: async () => { note(`u${who} summaries`); return { projects: [] }; },
      insights: async () => { note(`u${who} insights`); return EMPTY_INSIGHTS; },
      update: unused, create: unused, remove: unused, createProject: unused,
    };
  };
  const stops: Array<() => void> = [];
  function login() {
    const who = ++sessions;
    const data = create(`u${who}`, transportOf(who), { realtime: true, gcTime: 1_000_000 });
    const stream = data.syncError.subscribe(() => void errors.push(`${Date.now() - began} u${who} ${String(data.syncError.get())}`));
    const observer = new QueryObserver(data.insights.client, data.insights.options({ today: '2026-09-16', days: 28 }));
    const unobserve = observer.subscribe(() => {});
    stops.push(() => { stream.unsubscribe(); unobserve(); });
    return { data, who };
  }
  const watch = (name: string, promise: Promise<unknown>) =>
    void promise.then(() => note(`${name} ok`), (error: unknown) => note(`${name} no ${(error as Error).message}`));
  let session = login();
  watch('first', session.data.preload(week));
  await vi.advanceTimersByTimeAsync(0);
  const closing: Promise<unknown>[] = [];
  for (const [index, event] of events.entries()) {
    step = index;
    const { data } = session;
    if (event === 'signal') for (const listener of [...listeners]) listener();
    else if (event === 'pull') watch(`pull${index}`, data.pull());
    else if (event === 'ok' || event === 'more') {
      seq++;
      deltas.shift()?.ok({ tasks: [{ ...row(seq), syncSeq: seq, deleted: seq % 4 === 0 }], projects: [], cursor: seq, hasMore: event === 'more' });
    } else if (event === 'fail') deltas.shift()?.no(new Error(`fail${index}`));
    else if (event === 'expire') deltas.shift()?.no(new SyncCursorExpiredError());
    else if (event === 'half') await vi.advanceTimersByTimeAsync(1499);
    else if (event === 'long') await vi.advanceTimersByTimeAsync(15_000);
    else if (event === 'close') {
      watch(`close${index}`, Promise.all([data.taskView(week).cleanup(), data.taskView(other).cleanup(), data.projectView().cleanup(), data.tasks.cleanup(), data.projects.cleanup()]));
    } else if (event === 'closeTasks') {
      watch(`closeTasks${index}`, Promise.all([data.taskView(week).cleanup(), data.taskView(other).cleanup(), data.tasks.cleanup()]));
    } else if (event === 'open') watch(`open${index}`, data.preload(week));
    else if (event === 'load') { holdNext = true; watch(`load${index}`, data.preload(other)); }
    else if (event === 'loaded') { holdNext = false; snapshots.shift()?.(); }
    else if (event === 'relogin') {
      closing.push(data.dispose());
      session = login();
      watch(`relogin${index}`, session.data.preload(week));
    } else if (event === 'hide') {
      hidden = !hidden;
      focusManager.setFocused(!hidden);
      onlineManager.setOnline(!hidden);
    }
    if (flushes[index] !== false) {
      await vi.advanceTimersByTimeAsync(0);
      const state = session.data.dehydrate();
      states.push(JSON.stringify([state.cursor, state.tasks, state.scopes, String(session.data.syncError.get()), deltas.length]));
    }
  }
  step = 99;
  holdNext = false;
  for (const release of snapshots.splice(0)) release();
  await vi.advanceTimersByTimeAsync(100);
  closing.push(session.data.dispose());
  await vi.advanceTimersByTimeAsync(0);
  for (const { no } of deltas.splice(0)) no(new Error('late'));
  await vi.advanceTimersByTimeAsync(100_000);
  await Promise.all(closing);
  states.push(String(session.data.syncError.get()), String(listeners.size), String(vi.getTimerCount()));
  for (const stop of stops) stop();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
  const settled = / (ok|no .*)$/;
  const time = (line: string) => line.replace(/^-?\d+@/, '');
  const requests = calls.filter((line) => !settled.test(line)).map(time);
  const outcomes = calls.filter((line) => settled.test(line)).map(time).sort();
  return { calls: [...requests, ...outcomes], errors, states };
}

const SHARD = Number(process.env.SHARD ?? 0);
const OF = Number(process.env.OF ?? 1);
const DEPTH = Number(process.env.DEPTH ?? 3);
const WALK_MS = Number(process.env.WALK_MS ?? 5000);
const total = { runs: 0, changes: 0, errors: 0, subscribes: 0, retries: 0, different: 0 };
let first: unknown;
const groups = new Map<string, number>();
const samples = new Map<string, { events: readonly Event[]; flushes: readonly boolean[]; before: Trace; after: Trace }>();
type Trace = { calls: string[]; errors: string[]; states: string[] };
const part0 = (kinds: string[]) => kinds.join(' ;; ');
async function compare(events: readonly Event[], flushes: readonly boolean[] = []) {
  const before = await run(createOld as unknown as Create, events, flushes);
  const after = await run(createNew, events, flushes);
  total.runs++;
  total.changes += before.calls.filter((line) => line.includes(' changes ')).length;
  total.subscribes += before.calls.filter((line) => line.endsWith(' subscribe')).length;
  total.errors += before.errors.length;
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    total.different++;
    const kinds: string[] = [];
    const strip = (lines: string[]) => lines.map((line) => line.replace(/^-?\d+@/, ''));
    for (const part of ['calls', 'errors', 'states'] as const) {
      const [x, y] = [before[part], after[part]];
      const same = JSON.stringify(x) === JSON.stringify(y);
      if (same) continue;
      const sorted = JSON.stringify([...x].sort()) === JSON.stringify([...y].sort());
      const at = x.findIndex((line, i) => line !== y[i]);
      const word = (line?: string) => String(line).replace(/^-?\d+@/, '').replace(/\d+/g, 'n').slice(0, 60);
      kinds.push(`${part}${sorted ? ' order' : JSON.stringify(strip(x)) === JSON.stringify(strip(y)) ? ' step' : ''}: ${word(x[at])} | ${word(y[at])}`);
    }
    const kind = part0(kinds);
    groups.set(kind, (groups.get(kind) ?? 0) + 1);
    if (!samples.has(kind) || JSON.stringify(events).length < JSON.stringify(samples.get(kind)?.events).length) samples.set(kind, { events, flushes, before, after });
  }
}

it('짧은 사건 순서를 모두 넣는다', { timeout: 1_500_000 }, async () => {
  let index = 0;
  const visit = async (prefix: Event[], left: number): Promise<void> => {
    if (left === 0) {
      if (index++ % OF === SHARD) await compare(prefix);
      return;
    }
    for (const event of EVENTS) await visit([...prefix, event], left - 1);
  };
  for (const start of STARTS) await visit(start, DEPTH);
  console.log(`EXHAUSTIVE ${JSON.stringify({ depth: DEPTH, shard: SHARD, ...total })}`);
  if (first) console.log(`FIRST ${JSON.stringify(first).slice(0, 6000)}`);
  expect(total.different).toBe(0);
});

it('긴 순서를 무작위로, 일부는 한 틱에 겹쳐 넣는다', { timeout: 1_500_000 }, async () => {
  let a = 1000 + SHARD;
  const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  Object.assign(total, { runs: 0, changes: 0, errors: 0, subscribes: 0, different: 0 });
  first = undefined;
  groups.clear();
  samples.clear();
  const LEN = Number(process.env.LEN ?? 25);
  const until = performance.now() + WALK_MS;
  while (performance.now() < until) {
    const events = Array.from({ length: LEN }, () => EVENTS[Math.floor(rnd() * (EVENTS.length - (process.env.MODE === 'burst' ? 1 : 0)))] as Event);
    await compare(events, events.map(() => rnd() < (process.env.MODE === 'burst' ? 0.7 : 2)));
  }
  for (const [kind, count] of [...groups].sort((x, y) => y[1] - x[1]).slice(0, 12)) {
    const sample = samples.get(kind);
    if (!sample) continue;
    const { events, flushes, before, after } = sample;
    const at = Math.max(0, before.calls.findIndex((line, i) => line !== after.calls[i]));
    console.log(`GROUP ${count} ${kind}\nEV ${events.map((event, i) => event + (flushes[i] ? '' : '+')).join(' ')}\nCB ${JSON.stringify(before.calls.slice(Math.max(0, at - 5), at + 5))}\nCA ${JSON.stringify(after.calls.slice(Math.max(0, at - 5), at + 5))}\nEB ${JSON.stringify(before.errors)}\nEA ${JSON.stringify(after.errors)}`);
  }
  console.log(`WALK ${JSON.stringify({ shard: SHARD, ...total })}`);
  if (first) console.log(`FIRST ${JSON.stringify(first).slice(0, 6000)}`);
  expect(total.different).toBe(0);
});
