import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import type { ProjectChange, SyncChangesResponse, Task, TaskChange, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache as createNew } from '@/entities/task/server-cache';
import { createTaskServerCache as createOld } from '@/entities/task/server-cache-old';

type Create = typeof createNew;
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const next = { kind: 'range', from: '2026-09-21', to: '2026-09-27' } as const satisfies TaskScope;
const task = (id: string, date: string): Task => ({
  id, projectId: 'p1', title: id, date, startAt: '09:00', durationMin: 30, status: 'todo', version: 1,
});
const SHORT = [
  'save', 'remove', 'project', 'writeOk', 'writeFail', 'remoteTask', 'remoteProject', 'pull',
  'page', 'all', 'deltaFail', 'expired', 'broken', 'aggOk', 'aggFail', 'long', 'holdSnap', 'snapOk', 'dispose',
] as const;
const LONG = [
  ...SHORT, 'saveLate', 'create', 'writeLastOk', 'remoteOutside', 'remoteDelete', 'signal', 'snapFail', 'half', 'hide', 'offline',
  'leaveSummary', 'enterSummary', 'leaveInsights', 'enterInsights', 'enterDays7', 'scope', 'saveOutside', 'pull', 'page', 'remoteTask',
] as const;
type Event = (typeof LONG)[number];
type Step = { event: Event; flush: boolean };
const micro = async () => { for (let i = 0; i < 40; i++) await null; };
const settle = async () => { for (let i = 0; i < 3; i++) { await micro(); vi.advanceTimersByTime(i === 0 ? 0 : 1); } await micro(); };

const listenersOf = (manager: unknown) => (manager as { listeners: Set<unknown> }).listeners;
const immediate = globalThis.setImmediate;
const rejected: string[] = [];
process.on('unhandledRejection', (reason) => void rejected.push(String(reason)));

async function run(create: Create, steps: readonly Step[], seeded: boolean) {
  listenersOf(focusManager).clear();
  listenersOf(onlineManager).clear();
  rejected.length = 0;
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const began = Date.now();
  const log: string[] = [];
  const states: string[] = [];
  let step = 'start';
  const note = (line: string) => void log.push(`${step}@${Date.now() - began} ${line}`);
  let seq = 1;
  let made = 0;
  let auto = true;
  let holdSnap = false;
  let hidden = false;
  let offline = false;
  let disposed = false;
  const rows = new Map<string, TaskChange>();
  for (const row of [task('t1', '2026-09-16'), task('t2', '2026-09-17'), task('n1', '2026-09-22'), task('old', '2026-08-01')])
    rows.set(row.id, { ...row, syncSeq: 1, deleted: false });
  const projects = new Map<string, ProjectChange>([['p1', { id: 'p1', name: 'p1', color: 'blue', syncSeq: 1, deleted: false }]]);
  const bump = (id: string, patch: Partial<TaskChange>) => {
    const row = rows.get(id) as TaskChange;
    const changed = { ...row, ...patch, version: row.version + 1, syncSeq: ++seq };
    rows.set(id, changed);
    const { syncSeq: _s, deleted: _d, ...value } = changed;
    return value;
  };
  type Pending = { ok(): void; no(reason: unknown): void };
  type Delta = { items: Array<{ task?: TaskChange; project?: ProjectChange; syncSeq: number }>; since: number; top: number; ok(v: SyncChangesResponse): void; no(reason: unknown): void };
  const writes: Pending[] = [];
  const deltas: Delta[] = [];
  const snaps: Pending[] = [];
  const aggregates: Pending[] = [];
  const listeners = new Set<() => void>();
  const later = <T>(queue: Pending[], value: () => T) => new Promise<T>((resolve, reject) => queue.push({ ok: () => resolve(value()), no: reject }));
  const answer = <T>(name: string, value: T, signal: AbortSignal): Promise<T> => {
    note(name);
    if (auto) return Promise.resolve(value);
    signal.addEventListener('abort', () => note(`${name} 취소`));
    return later(aggregates, () => value);
  };
  const live = () => [...rows.values()].filter((row) => !row.deleted);
  const transport: TaskTransport = {
    snapshot: (scope) => {
      note(`snapshot ${JSON.stringify(scope)}`);
      const value = {
        tasks: live().filter((row) => matchesScope(row, scope)).map(({ syncSeq: _s, deleted: _d, ...row }) => row),
        projects: [...projects.values()].filter((row) => !row.deleted).map(({ syncSeq: _s, deleted: _d, ...row }) => row),
        cursor: seq,
      };
      if (!holdSnap) return Promise.resolve(value);
      return later(snaps, () => value);
    },
    changes: ({ cursor: since }) => {
      note(`changes ${since}`);
      const items = [
        ...[...rows.values()].map((row) => ({ task: row, syncSeq: row.syncSeq })),
        ...[...projects.values()].map((row) => ({ project: row, syncSeq: row.syncSeq })),
      ].filter((item) => item.syncSeq > since).sort((a, b) => a.syncSeq - b.syncSeq);
      return new Promise((ok, no) => deltas.push({ items, since, top: seq, ok, no }));
    },
    update: ({ id, patch }) => {
      note(`update ${id} ${JSON.stringify(patch)}`);
      if (patch.title === 'late') return later(writes, () => ({ task: bump(id, patch) }));
      const saved = { task: bump(id, patch) };
      return later(writes, () => saved);
    },
    create: (input) => {
      note(`create ${input.id}`);
      const row = { ...task(input.id, input.date), ...input };
      rows.set(input.id, { ...row, syncSeq: ++seq, deleted: false });
      return later(writes, () => ({ task: row }));
    },
    remove: (id) => { note(`remove ${id}`); bump(id, { deleted: true }); return later(writes, () => ({ id })); },
    createProject: (input) => {
      note(`createProject ${input.id}`);
      const syncSeq = ++seq;
      projects.set(input.id, { ...input, syncSeq, deleted: false });
      return later(writes, () => ({ project: { ...input }, syncSeq }));
    },
    subscribe: (listener) => { note('subscribe'); listeners.add(listener); return () => { note('unsubscribe'); listeners.delete(listener); }; },
    summaries: (signal) => answer('summaries', {
      projects: [...projects.values()].filter((row) => !row.deleted).map(({ syncSeq: _s, deleted: _d, ...row }) => ({
        ...row, totalCount: live().length, doneCount: live().filter((t) => t.status === 'done').length,
      })),
    }, signal),
    insights: (input, signal) => answer(`insights ${input.days}`, { ...emptyInsights(input), overdue: { count: seq, tasks: [] } }, signal),
  };
  const watch = (name: string, promise: Promise<unknown>) =>
    void promise.then(() => note(`= ${name} ok`), (error: unknown) => note(`= ${name} ${(error as Error).name} ${(error as Error).message}`));

  const { syncSeq: _s, deleted: _d, ...first } = rows.get('t1') as TaskChange;
  const data = create('u1', transport, {
    realtime: true,
    initial: seeded ? {
      userId: 'u1', cursor: 1, tasks: [first], projects: [{ id: 'p1', name: 'p1', color: 'blue' }], scopes: [{ kind: 'projects' }, week],
      summaries: [{ id: 'p1', name: 'p1', color: 'blue', totalCount: 4, doneCount: 0 }],
    } : undefined,
  });
  const versions = data.reportedVersions.subscribe(() => note(`versions ${JSON.stringify([...data.reportedVersions.get()])}`));
  const view = data.summaryView();
  const observe = (days: 7 | 28) => {
    const observer = new QueryObserver(data.insights.client, data.insights.options({ today: '2026-09-16', days }));
    return { observer, stop: observer.subscribe((result) => note(`insights화면 ${days} ${result.status} ${result.fetchStatus} ${result.data?.overdue.count} ${result.failureCount}`)) };
  };
  const enterSummary = () => view.subscribeChanges(() => note(`집계화면 ${JSON.stringify([...view.values()].map((r) => [r.id, r.totalCount, r.doneCount]))}`));
  watch('first', data.preload(week));
  watch('firstSummaries', data.preloadSummaries());
  let summary: ReturnType<typeof enterSummary> | undefined = enterSummary();
  let insights: ReturnType<typeof observe> | undefined = observe(28);
  let days7: ReturnType<typeof observe> | undefined;
  await settle();
  for (const { ok, items, top } of deltas.splice(0)) ok({ tasks: items.flatMap((i) => i.task ?? []), projects: items.flatMap((i) => i.project ?? []), cursor: top, hasMore: false });
  await settle();
  auto = false;

  function reply(kind: 'page' | 'all' | 'broken') {
    const delta = deltas.shift();
    if (!delta) return;
    const items = kind === 'page' ? delta.items.slice(0, 1) : delta.items;
    const hasMore = items.length < delta.items.length;
    const broken = { id: 'p1', color: 'blue' as const, syncSeq: 0, deleted: false, get name(): string { throw new Error('반영 실패'); } };
    note(`델타 ${kind} 업무 ${items.filter((i) => i.task).length} 프로젝트 ${items.filter((i) => i.project).length} 더 ${hasMore}`);
    delta.ok({
      tasks: items.flatMap((i) => i.task ?? []), projects: [...items.flatMap((i) => i.project ?? []), ...(kind === 'broken' ? [broken] : [])],
      cursor: hasMore ? (items.at(-1)?.syncSeq ?? delta.since) : delta.top, hasMore,
    });
  }
  const known = (id: string) => { const { syncSeq: _q, deleted: _x, ...row } = rows.get(id) as TaskChange; return row; };
  const toggle = (id: string) => (rows.get(id)?.status === 'done' ? 'todo' : 'done');
  const acts: Record<Event, () => void> = {
    save: () => watch('save', data.commands.setTaskStatus({ taskId: 't1', status: toggle('t1') })),
    saveLate: () => watch('saveLate', data.commands.renameTask({ taskId: 't2', title: 'late' })),
    saveOutside: () => watch('saveOutside', data.commands.setTaskStatus({ taskId: 'old', status: toggle('old'), task: known('old') })),
    remove: () => watch('remove', data.commands.deleteTask({ taskId: 't2' })),
    create: () => { const id = `c${++made}`; watch('create', data.commands.createTask({ id, projectId: 'p1', title: id, date: '2026-09-18', startAt: '10:00', durationMin: 30 })); },
    project: () => { const id = `q${++made}`; watch('project', data.commands.createProject({ id, name: id, color: 'mint' })); },
    writeOk: () => writes.shift()?.ok(),
    writeLastOk: () => writes.pop()?.ok(),
    writeFail: () => writes.shift()?.no(new Error('저장 실패')),
    remoteTask: () => void bump('t1', { title: `r${seq}` }),
    remoteOutside: () => void bump('old', { title: `r${seq}` }),
    remoteDelete: () => void bump('t2', { deleted: true }),
    remoteProject: () => { const row = projects.get('p1') as ProjectChange; projects.set('p1', { ...row, name: `r${seq}`, syncSeq: ++seq }); },
    signal: () => { for (const listener of [...listeners]) listener(); },
    pull: () => watch('pull', data.pull()),
    page: () => reply('page'),
    all: () => reply('all'),
    broken: () => reply('broken'),
    deltaFail: () => { if (deltas.length) note('델타 실패'); deltas.shift()?.no(new Error('네트워크')); },
    expired: () => { if (deltas.length) note('델타 만료'); deltas.shift()?.no(new SyncCursorExpiredError()); },
    holdSnap: () => { holdSnap = true; },
    snapOk: () => { holdSnap = false; for (const snap of snaps.splice(0)) snap.ok(); },
    snapFail: () => { holdSnap = false; for (const snap of snaps.splice(0)) snap.no(new Error('스냅샷 실패')); },
    scope: () => watch('scope', data.preload(next)),
    aggOk: () => { for (const one of aggregates.splice(0)) one.ok(); },
    aggFail: () => { for (const one of aggregates.splice(0)) one.no(new Error('503')); },
    half: () => void vi.advanceTimersByTime(1499),
    long: () => void vi.advanceTimersByTime(31_000),
    hide: () => { hidden = !hidden; focusManager.setFocused(!hidden); },
    offline: () => { offline = !offline; onlineManager.setOnline(!offline); },
    leaveSummary: () => { summary?.unsubscribe(); summary = undefined; },
    enterSummary: () => { summary ??= enterSummary(); },
    leaveInsights: () => { insights?.stop(); insights = undefined; days7?.stop(); days7 = undefined; },
    enterInsights: () => { insights ??= observe(28); },
    enterDays7: () => { days7 ??= observe(7); },
    dispose: () => { if (disposed) return; disposed = true; note('세션 끝'); watch('dispose', data.dispose()); },
  };
  const state = () => {
    const { cursor, scopes, summaries } = data.dehydrate();
    return JSON.stringify([
      cursor, scopes, summaries, [...data.tasks.values()], [...data.projects.values()], [...view.values()], view.status,
      [...data.reportedVersions.get()], String(data.syncError.get()), data.insights.client.isFetching(),
      data.insights.client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.status, q.state.isInvalidated, q.state.dataUpdateCount]),
      deltas.length, aggregates.length, writes.length, snaps.length, vi.getTimerCount(), listenersOf(focusManager).size, listenersOf(onlineManager).size,
    ]);
  };
  for (const [index, { event, flush }] of steps.entries()) {
    step = `${index}`;
    try { acts[event](); } catch (error) { note(`! ${event} ${(error as Error).message}`); }
    if (flush) { await settle(); states.push(state()); }
  }
  step = 'end';
  await settle();
  states.push(state());
  if (!disposed) watch('dispose', data.dispose());
  await settle();
  acts.snapOk(); acts.aggOk(); for (const w of writes.splice(0)) w.ok(); for (const d of deltas.splice(0)) d.no(new Error('늦음'));
  await settle();
  vi.advanceTimersByTime(100_000);
  await settle();
  versions.unsubscribe(); summary?.unsubscribe(); insights?.stop(); days7?.stop();
  vi.advanceTimersByTime(700_000);
  await settle();
  const left = `${vi.getTimerCount()} ${listeners.size} ${listenersOf(focusManager).size} ${listenersOf(onlineManager).size}`;
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
  await new Promise((resolve) => immediate(resolve));
  states.push(left, JSON.stringify(rejected));
  return { log, states, left, rejected: rejected.length };
}

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number) as [number, number];
const MS = Number(process.env.MS ?? 40_000);
const total: Record<string, number> = { 순서: 0, 다름: 0 };
const count = (name: string, n: number) => { total[name] = (total[name] ?? 0) + n; };
const seen = new Set<string>();
let sample = '';
const kinds = new Map<string, number>();

function measure(log: string[]) {
  const lines = log.map((line) => line.replace(/^\S+ /, ''));
  const body = lines.slice(lines.findIndex((_, i) => !log[i]?.startsWith('start@')) >>> 0);
  const ended = body.indexOf('세션 끝');
  const active = ended < 0 ? body : body.slice(0, ended);
  const asks = (part: string[]) => part.filter((line) => line === 'summaries' || line.startsWith('insights 2') || line.startsWith('insights 7')).length;
  count('집계 요청', asks(active));
  count('취소된 집계 요청', active.filter((line) => line.endsWith('취소')).length);
  count('버전 기록이 바뀜', active.filter((line) => line.startsWith('versions ')).length);
  let from = -1;
  let pages = 0;
  for (const [i, line] of active.entries()) {
    if (line.startsWith('델타 ')) {
      if (from < 0) from = i;
      if (line === '델타 만료') count('커서 만료', 1);
      else if (line === '델타 실패') count(pages > 0 ? '쪽을 받은 뒤 실패' : '첫 쪽에서 실패', 1);
      else {
        pages++;
        if (line.includes('broken')) count('반영하다 실패', 1);
        if (line.includes('업무 0 프로젝트 0')) count('빈 델타', 1);
        if (/프로젝트 [1-9]/.test(line)) count('프로젝트가 든 델타', 1);
        if (/업무 [1-9]/.test(line)) count('업무가 든 델타', 1);
        if (line.endsWith('더 true')) { count('이어지는 쪽', 1); continue; }
      }
      if (line === '델타 만료') continue;
      const until = active.findIndex((other, j) => j > i && /^(델타|update|create|remove|changes)/.test(other));
      const after = asks(active.slice(from, until < 0 ? undefined : until));
      count(after > 0 ? '이어받기 끝에 다시 읽음' : '이어받기 끝에 읽지 않음', 1);
      from = -1;
      pages = 0;
    }
  }
  if (ended >= 0) {
    count('도중에 세션을 끝냄', 1);
    if (from >= 0) count('이어받는 중에 세션을 끝냄', 1);
    if (asks(body.slice(ended)) > 0) count('세션을 끝낸 뒤의 집계 요청', 1);
  }
}

async function compare(steps: readonly Step[], seeded: boolean) {
  const old = createOld as unknown as Create;
  const other = process.env.SAME ? old : createNew;
  const flip = process.env.FLIP ? await run(other, steps, seeded) : undefined;
  const before = await run(old, steps, seeded);
  const after = flip ?? (await run(other, steps, seeded));
  count('순서', 1);
  measure(before.log);
  if (before.left !== '0 0 0 0') count('옛 코드에 남은 것', 1);
  if (after.left !== '0 0 0 0') count('새 코드에 남은 것', 1);
  count('옛 코드의 처리되지 않은 거절', before.rejected);
  count('새 코드의 처리되지 않은 거절', after.rejected);
  for (const state of before.states) if (seen.size < 2_000_000) seen.add(state);
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  count('다름', 1);
  {
    const i = before.log.findIndex((line, k) => line !== after.log[k]);
    const j = before.states.findIndex((line, k) => line !== after.states[k]);
    const strip = (line?: string) => line?.replace(/^\S+ /, '');
    const x = i >= 0 || after.log.length !== before.log.length ? `log 옛 ${strip(before.log[i])} / 새 ${strip(after.log[i])}` : `state ${j}/${before.states.length} ${before.states[j]?.slice(-60)} / ${after.states[j]?.slice(-60)}`;
    kinds.set(x, (kinds.get(x) ?? 0) + 1);
  }
  if (sample) return;
  const at = before.log.findIndex((line, i) => line !== after.log[i]);
  const st = before.states.findIndex((line, i) => line !== after.states[i]);
  sample = `${seeded} ${steps.map((s) => s.event + (s.flush ? '' : '*')).join(' ')}\n 옛 로그 ${at}: ${before.log.slice(Math.max(0, at - 2), at + 4).join(' | ')}\n 새 로그 ${after.log.slice(Math.max(0, at - 2), at + 4).join(' | ')}\n 상태 ${st}\n  ${before.states[st]?.slice(0, 700)}\n  ${after.states[st]?.slice(0, 700)}`;
}
function report(name: string) {
  console.log(`RESULT ${name} ${process.env.SHARD ?? ''} ${JSON.stringify(total)} 다른 상태 ${seen.size}`);
  console.log(`DIFF KINDS ${[...kinds].map(([k, n]) => `${n}x ${k}`).join('\n')}`);
  if (sample) console.log(`DIFF ${sample}`);
}

const STARTS: Event[][] = [['remoteTask', 'remoteProject', 'pull'], ['save', 'pull'], ['project', 'pull', 'page'], ['holdSnap', 'remoteTask', 'pull', 'expired']];

it.runIf(process.env.KIND290 === 'short')('짧은 순서 전수', { timeout: 900_000 }, async () => {
  let index = 0;
  for (const [s, start] of STARTS.entries())
    for (const a of SHORT) for (const b of SHORT) for (const c of SHORT) {
      if (index++ % shards !== shard) continue;
      await compare([...start, a, b, c].map((event) => ({ event, flush: true })), s % 2 === 1);
    }
  report('short');
  expect(total.다름).toBe(0);
});

it.runIf(process.env.KIND290 === 'long')('긴 무작위 순서', { timeout: 900_000 }, async () => {
  let x = ((Number(process.env.RAND ?? 1) * 1000 + shard + 1) * 2654435761) >>> 0;
  const pick = (n: number) => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x % n; };
  const draw = () => {
    const end = pick(3) === 0 ? 5 + pick(25) : -1;
    return Array.from({ length: 30 }, (_, i): Step => {
      let event = LONG[pick(LONG.length)] as Event;
      while (event === 'dispose') event = LONG[pick(LONG.length)] as Event;
      return { event: i === end ? 'dispose' : event, flush: pick(4) !== 0 };
    });
  };
  const warm = (['leaveSummary', 'dispose', 'enterSummary'] as const).map((event) => ({ event, flush: true }));
  const lefts: string[] = [];
  for (let i = 0; i < 3; i++) lefts.push((await run(createOld as unknown as Create, warm, true)).left);
  console.log(`RESULT 데우기 ${JSON.stringify(lefts)}`);
  const until = performance.now() + MS;
  while (performance.now() < until) {
    const steps = draw();
    await compare(steps, pick(2) === 0);
  }
  report('long');
  expect(total.다름).toBe(0);
});
