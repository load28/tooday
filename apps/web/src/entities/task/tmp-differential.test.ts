import { type Project, type ProjectChange, type Task, type TaskChange, type TaskScope } from '@tooday/shared';
import { QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache as createNew } from '@/entities/task/server-cache';
import { createTaskServerCache as createOld } from '@/entities/task/server-cache-old';

type Create = typeof createNew;

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DATES = ['2026-09-14', '2026-09-16', '2026-09-23', '2026-10-01'];
const SCOPES: TaskScope[] = [
  { kind: 'projects' },
  { kind: 'range', from: '2026-09-14', to: '2026-09-20' },
  { kind: 'range', from: '2026-09-21', to: '2026-09-27' },
  { kind: 'project', projectId: 'p1' },
  { kind: 'project', projectId: 'p2' },
  { kind: 'task', id: 't1' },
  { kind: 'task', id: 't4' },
];

function world(seed: number, projectDeletes: boolean) {
  const net = rng(seed * 7919 + 1);
  const failRate = [0.04, 0.3, 0.7][seed % 3] as number;
  const seen = { failed: 0, expired: 0, more: 0 };
  const startedAt = Date.now();
  const note = (line: string) => void log.push(`${Date.now() - startedAt} ${line}`);
  let cursor = 0;
  let pruned = 0;
  const tasks = new Map<string, TaskChange>();
  const projects = new Map<string, ProjectChange>();
  const listeners = new Set<() => void>();
  const log: string[] = [];
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const notify = () => {
    for (const listener of [...listeners]) setTimeout(listener, 1 + net() * 60);
  };
  const live = (row: TaskChange): Task => {
    const { syncSeq: _s, deleted: _d, ...task } = row;
    return task;
  };
  const plain = (row: ProjectChange): Project => ({ id: row.id, name: row.name, color: row.color });
  async function call<T>(name: string, arg: unknown, signal: AbortSignal | undefined, work: () => T): Promise<T> {
    note(`${name} ${JSON.stringify(arg)}`);
    await sleep(1 + net() * 80);
    if (net() < (name === 'changes' ? failRate : 0.04)) {
      if (name === 'changes') seen.failed++;
      throw new Error(`${name} failed`);
    }
    const result = structuredClone(work());
    notify();
    await sleep(1 + net() * 120);
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    return result;
  }
  const api = {
    putTask(id: string, patch: Partial<Task>) {
      const before = tasks.get(id);
      if (before?.deleted) return before;
      const base = before ?? { id, projectId: null, title: id, date: DATES[0] as string, startAt: '09:00', durationMin: 30, status: 'todo', version: 0 };
      const row = { ...base, ...patch, version: base.version + 1, syncSeq: ++cursor, deleted: false } as TaskChange;
      tasks.set(id, row);
      return row;
    },
    dropTask(id: string) {
      const row = tasks.get(id);
      if (row && !row.deleted) tasks.set(id, { ...row, deleted: true, version: row.version + 1, syncSeq: ++cursor });
    },
    putProject(id: string, name: string) {
      if (projects.get(id)?.deleted) return;
      projects.set(id, { id, name, color: 'blue', syncSeq: ++cursor, deleted: false });
    },
    dropProject(id: string) {
      const row = projects.get(id);
      if (projectDeletes && row && !row.deleted) projects.set(id, { ...row, deleted: true, syncSeq: ++cursor });
    },
    prune() {
      for (const map of [tasks, projects] as Map<string, { syncSeq: number; deleted: boolean }>[])
        for (const [id, row] of map)
          if (row.deleted) {
            pruned = Math.max(pruned, row.syncSeq);
            map.delete(id);
          }
    },
    notify,
  };
  const transport: TaskTransport = {
    snapshot: (scope, signal) =>
      call('snapshot', scope, signal, () => ({
        tasks: [...tasks.values()].filter((row) => !row.deleted && matchesScope(live(row), scope)).map(live),
        projects: [...projects.values()].filter((row) => !row.deleted).map(plain),
        cursor,
      })),
    changes: ({ cursor: since }, signal) =>
      call('changes', since, signal, () => {
        if (since > 0 && since < pruned) {
          seen.expired++;
          return 'expired' as const;
        }
        const rows = [...tasks.values(), ...projects.values()].map((row) => row.syncSeq).filter((seq) => seq > since);
        const seqs = [...new Set(rows)].sort((a, b) => a - b);
        if (seqs.length > 3) seen.more++;
        const upTo = seqs.length > 3 ? (seqs[2] as number) : cursor;
        return {
          tasks: [...tasks.values()].filter((row) => row.syncSeq > since && row.syncSeq <= upTo),
          projects: [...projects.values()].filter((row) => row.syncSeq > since && row.syncSeq <= upTo),
          cursor: upTo,
          hasMore: seqs.length > 3,
        };
      }).then((result) => {
        if (result === 'expired') throw new SyncCursorExpiredError();
        return result;
      }),
    update: ({ id, patch }, signal) =>
      call('update', [id, patch], signal, () => {
        const row = tasks.get(id);
        if (!row || row.deleted) return null;
        return { task: live(api.putTask(id, patch as Partial<Task>)) };
      }).then((result) => {
        if (!result) throw new Error('missing');
        return result;
      }),
    create: (input, signal) => call('create', input, signal, () => ({ task: live(api.putTask(input.id as string, input as Partial<Task>)) })),
    createProject: (input, signal) =>
      call('createProject', input, signal, () => {
        const id = input.id as string;
        if (!projects.has(id)) api.putProject(id, input.name);
        const row = projects.get(id) as ProjectChange;
        return { project: plain(row), syncSeq: row.syncSeq };
      }),
    remove: (id, signal) =>
      call('remove', id, signal, () => {
        api.dropTask(id);
        return { id };
      }),
    subscribe(listener) {
      note('subscribe');
      listeners.add(listener);
      return () => {
        note('unsubscribe');
        listeners.delete(listener);
      };
    },
    summaries: async () => {
      note('summaries');
      return { projects: [] };
    },
    insights: async () => {
      note('insights');
      return EMPTY_INSIGHTS;
    },
  };
  return { api, transport, log, note, seen, tasks, projects, live, plain };
}

async function run(create: Create, seed: number, projectDeletes: boolean) {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const op = rng(seed);
  const pick = <T>(items: readonly T[]) => items[Math.floor(op() * items.length)] as T;
  const { api, transport, log, note, seen, tasks, projects, live, plain } = world(seed, projectDeletes);
  api.putProject('p1', 'one');
  api.putProject('p2', 'two');
  for (const id of ['t1', 't2', 't3']) api.putTask(id, { date: pick(DATES), projectId: pick(['p1', 'p2', null]) });
  const realtime = op() < 0.8;
  const held = op() < 0.6;
  const settled: string[] = [];
  const watch = (name: string, promise: Promise<unknown>) =>
    void promise.then(
      () => settled.push(`${name} ok`),
      (error: unknown) => settled.push(`${name} ${(error as Error).message}`),
    );
  let data = create('u1', transport, { realtime: false, gcTime: 400 });
  if (op() < 0.5) {
    watch('ssr', data.preload(SCOPES[1] as TaskScope));
    await vi.advanceTimersByTimeAsync(1000);
    const initial = structuredClone(data.dehydrate());
    await data.dispose();
    data = create('u1', transport, { realtime, gcTime: 400, initial });
  } else {
    await data.dispose();
    data = create('u1', transport, { realtime, gcTime: 400 });
  }
  const holds = held ? [data.tasks.subscribeChanges(() => {}), data.projects.subscribeChanges(() => {})] : [];
  const observer = new QueryObserver(data.insights.client, data.insights.options({ today: '2026-09-16', days: 28 }));
  const unobserve = observer.subscribe(() => {});
  let errorChanges = 0;
  const errors = data.syncError.subscribe(() => {
    errorChanges++;
    note(`error ${String(data.syncError.get())}`);
  });
  const view = () => {
    const state = data.dehydrate();
    return {
      cursor: state.cursor,
      scopes: state.scopes.map((scope) => JSON.stringify(scope)).sort(),
      tasks: state.tasks.map((row) => JSON.stringify(row)).sort(),
      projects: state.projects.map((row) => JSON.stringify(row)).sort(),
      error: String(data.syncError.get()),
      log: log.length,
      settled: settled.length,
    };
  };
  const trace: unknown[] = [];
  let fresh = 4;
  for (let step = 0; step < 70; step++) {
    const roll = op();
    const id = pick(['t1', 't2', 't3', 't4', 't5']);
    const pid = pick(['p1', 'p2', 'p3', 'p4']);
    const date = pick(DATES);
    const scope = pick(SCOPES);
    const partial = op() < 0.5;
    if (roll < 0.14) api.putTask(id, { date, title: `r${step}`, projectId: pick(['p1', 'p2', null]) });
    else if (roll < 0.18) api.dropTask(id);
    else if (roll < 0.25) api.putProject(pid, `r${step}`);
    else if (roll < 0.28) api.dropProject(pid);
    else if (roll < 0.45) watch(`preload${step}`, data.preload(scope));
    else if (roll < 0.58) watch(`pull${step}`, data.pull());
    else if (roll < 0.63) watch(`status${step}`, data.commands.setTaskStatus({ taskId: id, status: partial ? 'done' : 'todo' }));
    else if (roll < 0.67) watch(`delete${step}`, data.commands.deleteTask({ taskId: id }));
    else if (roll < 0.71)
      watch(
        `create${step}`,
        data.commands.createTask({ id: `t${fresh++}`, projectId: null, title: 'n', date, startAt: '10:00', durationMin: 30 }),
      );
    else if (roll < 0.77) watch(`project${step}`, data.commands.createProject({ id: pid, name: `c${step}`, color: 'mint' }));
    else if (roll < 0.8) api.prune();
    else if (roll < 0.85 && !held) {
      const views = SCOPES.flatMap((item) => (item.kind === 'projects' ? [] : [data.taskView(item).cleanup()]));
      watch(`cleanup${step}`, Promise.all([...views, data.tasks.cleanup()]));
      if (partial) watch(`cleanupProjects${step}`, Promise.all([data.projectView().cleanup(), data.projects.cleanup()]));
    }
    api.notify();
    const wait = op();
    await vi.advanceTimersByTimeAsync(wait < 0.3 ? 0 : wait < 0.9 ? Math.floor(op() * 200) : Math.floor(op() * 8000));
    trace.push(view());
  }
  if (seed % 2) for (let i = 0; i < 6; i++) {
    watch(`end${i}`, data.pull());
    await vi.advanceTimersByTimeAsync(700);
  }
  trace.push(view());
  api.notify();
  await vi.advanceTimersByTimeAsync(op() < 0.5 ? 0 : Math.floor(op() * 60));
  const disposing = data.dispose();
  note('dispose called');
  await disposing;
  api.notify();
  await vi.advanceTimersByTimeAsync(100_000);
  note(`end ${String(data.syncError.get())}`);
  unobserve();
  errors.unsubscribe();
  for (const hold of holds) hold.unsubscribe();
  vi.useRealTimers();
  vi.restoreAllMocks();
  void live;
  void plain;
  void tasks;
  void projects;
  return { trace, log, settled, seen, errorChanges };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const SEEDS = Number(process.env.SEEDS ?? 300);
const BASE = Number(process.env.BASE ?? 1);
type Run = Awaited<ReturnType<typeof run>>;
const withoutClearAtDispose = (result: Run) => {
  const called = result.log.findIndex((line) => line.endsWith(' dispose called'));
  const at = result.log[called]?.split(' ')[0];
  const isClear = (index: number) => Math.abs(index - called) === 1 && result.log[index] === `${at} error null`;
  return JSON.stringify({ ...result, log: result.log.filter((_, index) => !isClear(index)) });
};

it('옛 캐시와 새 캐시는 같은 사건에서 같은 때 같은 요청을 보낸다', { timeout: 600_000 }, async () => {
  const different: number[] = [];
  const onlyClear: number[] = [];
  let first: unknown;
  const total = { lines: 0, changes: 0, failed: 0, expired: 0, more: 0, errorChanges: 0, insights: 0, unsubscribed: 0 };
  for (let seed = BASE; seed < BASE + SEEDS; seed++) {
    const before = await run(createOld as unknown as Create, seed, false);
    const after = await run(createNew, seed, false);
    total.lines += before.log.length;
    total.changes += before.log.filter((line) => line.includes(' changes ')).length;
    total.insights += before.log.filter((line) => line.endsWith(' insights')).length;
    total.unsubscribed += before.log.filter((line) => line.endsWith(' unsubscribe')).length;
    total.failed += before.seen.failed;
    total.expired += before.seen.expired;
    total.more += before.seen.more;
    total.errorChanges += before.errorChanges;
    if (JSON.stringify(before) !== JSON.stringify(after) && withoutClearAtDispose(before) === withoutClearAtDispose(after)) {
      onlyClear.push(seed);
      if (onlyClear.length === 1) console.log(`CLEAR ${JSON.stringify([before.log.slice(-5), after.log.slice(-5)])}`);
    } else if (JSON.stringify(before) !== JSON.stringify(after)) {
      different.push(seed);
      if (!first) {
        const at = before.log.findIndex((line, index) => line !== after.log[index]);
        first = { seed, at, before: before.log.slice(Math.max(0, at - 4), at + 4), after: after.log.slice(Math.max(0, at - 4), at + 4) };
      }
    }
  }
  console.log(`DIFF ${JSON.stringify({ base: BASE, seeds: SEEDS, onlyClear: onlyClear.length, different: different.length, sample: different.slice(0, 5), ...total })}`);
  if (first) console.log(`FIRST ${JSON.stringify(first)}`);
  expect(different).toEqual([]);
});
