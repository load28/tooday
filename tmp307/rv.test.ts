import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import type { ProjectChange, Task, TaskChange, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import type { createTaskServerCache, TaskHydration } from '@/entities/task/server-cache';

const IMPL = process.env.IMPL ?? 'new';
const [SHARD, SHARDS] = (process.env.SHARD ?? '0/1').split('/').map(Number) as [number, number];
const N = Number(process.env.N ?? 200);
const DUMP = process.env.DUMP ? Number(process.env.DUMP) : -1;
const realImmediate = globalThis.setImmediate;
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const after = { kind: 'range', from: '2026-09-21', to: '2026-09-27' } as const satisfies TaskScope;
const unhandled: string[] = [];
process.on('unhandledRejection', (reason) => void unhandled.push(String(reason)));

function mix(...parts: number[]): number {
  let h = 2166136261;
  for (const part of parts) {
    h ^= part;
    h = Math.imul(h, 16777619);
    h ^= h >>> 13;
    h = Math.imul(h, 1540483477);
    h ^= h >>> 15;
  }
  return h >>> 0;
}
const ROWS: Array<[string, string]> = [['t1', '2026-09-16'], ['t2', '2026-09-17'], ['t3', '2026-09-18'], ['n1', '2026-09-22'], ['old', '2026-08-01']];
const KINDS = ['snapshot', 'changes', 'write', 'summaries', 'insights', 'plan', 'random', 'signal'] as const;
type Kind = (typeof KINDS)[number];
const EVENTS = [
  'done', 'done', 'rename', 'renameTwice', 'doneOutside', 'remove', 'create', 'project', 'project',
  'remote', 'remote', 'remote', 'remoteOutside', 'remoteDelete', 'remoteProject', 'remoteProjectNew', 'remoteBurst',
  'pull', 'pull', 'signal', 'expireOnce', 'expireOnce', 'breakOnce', 'breakOnce', 'summaryLeave', 'summaryEnter', 'summaryEnter',
  'insightsLeave', 'insightsEnter', 'insightsEnter', 'insights7', 'viewAfter', 'viewLeave', 'viewEnter', 'preloadSummaries',
  'hide', 'show', 'offline', 'online', 'failOn', 'failOff', 'failOff',
] as const;
export const seenCounts: Record<string, number> = {};
const count = (name: string) => { seenCounts[name] = (seenCounts[name] ?? 0) + 1; };

let leakNote = '';
let focusBy: string[] = [];
async function run(create: typeof createTaskServerCache, seed: number) {
  const counters = new Map<Kind, number>();
  const draw = (kind: Kind, below: number): number => {
    const n = counters.get(kind) ?? 0;
    counters.set(kind, n + 1);
    return mix(seed, KINDS.indexOf(kind) + 1, n) % below;
  };
  const cfg = {
    seeded: mix(seed, 101) % 2 === 0,
    realtime: mix(seed, 102) % 3 !== 0,
    gcTime: mix(seed, 103) % 3 === 0 ? 1500 : undefined,
    page: 1 + (mix(seed, 104) % 3),
    latency: [1, 40, 600, 5000][mix(seed, 105) % 4] as number,
    fail: [0, 12, 45][mix(seed, 106) % 3] as number,
    honorAbort: mix(seed, 107) % 2 === 0,
    span: [200, 3000, 20_000][mix(seed, 108) % 3] as number,
    disposeAt: mix(seed, 109) % 2 === 0 ? mix(seed, 110) % 20_000 : -1,
  };
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.spyOn(Math, 'random').mockImplementation(() => draw('random', 1_000_000) / 1_000_000);
  const born = Date.now();
  const open = new Map<unknown, string>();
  if (process.env.LEAK) {
    const set = globalThis.setTimeout; const clear = globalThis.clearTimeout;
    globalThis.setTimeout = ((fn: () => void, ms?: number) => { const id = set(() => { open.delete(id); fn(); }, ms); open.set(id, `${ms}ms@${Date.now() - born} ${(new Error().stack ?? '').split('\n').slice(2, 7).map((l) => l.trim().replace(/\(?\/.*\/(packages|src|dist|build)\//, '')).join(' < ')}`); return id; }) as never;
    globalThis.clearTimeout = ((id: never) => { open.delete(id); clear(id); }) as never;
  }
  let tick = 0;
  let mine = 0;
  const trace: string[] = [];
  const proto = focusManager as unknown as { subscribe(l: () => void): () => void; __raw?: typeof focusManager.subscribe };
  if (process.env.LEAK) {
    const raw = (proto.__raw ??= focusManager.subscribe);
    proto.subscribe = (l) => { focusBy.push(`${trace.length}줄 ${Date.now() - born} ${disposed} ${(new Error().stack ?? '').split('\n').slice(2, 14).map((x) => x.trim().replace(/\(?\S*\/(packages|src|dist|build|esm|modern)\//, '')).join(' < ')}`); return raw.call(focusManager, l as never); };
  }
  const note = (line: string) => void trace.push(`${Date.now() - born}/${tick} ${line}`);
  const at = (ms: number, act: () => void) => { mine++; setTimeout(() => { mine--; act(); }, ms); };
  const flush = async () => { tick = 0; for (let i = 0; i < 80; i++) { await null; tick++; } };

  let seq = 5;
  let made = 0;
  let expireNext = false;
  let breakNext = false;
  let failing = false;
  let disposed = false;
  let pulledPages = 0;
  let aggregatesOpen = 0;
  let changesOpen = 0;
  const rows = new Map<string, TaskChange>(ROWS.map(([id, date]) => [id, {
    id, projectId: 'p1', title: id, date, startAt: '09:00', durationMin: 30, status: 'todo', version: 1, syncSeq: 1, deleted: false,
  }]));
  const projects = new Map<string, ProjectChange>([['p1', { id: 'p1', name: 'p1', color: 'blue', syncSeq: 1, deleted: false }]]);
  const plain = ({ syncSeq: _s, deleted: _d, ...row }: TaskChange): Task => row;
  const bump = (id: string, patch: Partial<TaskChange>): Task => {
    const row = rows.get(id);
    if (!row) throw new Error('없음');
    const changed = { ...row, ...patch, version: row.version + 1, syncSeq: ++seq };
    rows.set(id, changed);
    return plain(changed);
  };
  const live = () => [...rows.values()].filter((row) => !row.deleted);
  const versionsNow = () => JSON.stringify([...data.reportedVersions.get()].map(([id, version]) => [id, String(version)]));

  function respond<T>(kind: Kind, label: string, value: () => T, signal?: AbortSignal, lateState = true): Promise<T> {
    const ms = draw(kind, cfg.latency);
    const lost = failing || draw(kind, 100) < cfg.fail;
    const early = lateState ? undefined : value();
    note(`> ${label}`);
    return new Promise<T>((resolve, reject) => {
      signal?.addEventListener('abort', () => {
        note(`x ${label}`);
        if (cfg.honorAbort) reject(new DOMException('중단', 'AbortError'));
      });
      at(ms, () => {
        note(`< ${label} ${lost ? '실패' : '성공'}`);
        if (lost) reject(new Error('네트워크'));
        else resolve(lateState ? value() : (early as T));
      });
    });
  }
  const signalAll = () => { for (const listener of [...listeners]) at(draw('signal', 60), listener); };
  const listeners = new Set<() => void>();
  const transport: TaskTransport = {
    snapshot: (scope, signal) => respond('snapshot', `snapshot ${JSON.stringify(scope)}`, () => ({
      tasks: scope.kind === 'projects' ? [] : live().filter((row) => matchesScope(row, scope)).map(plain),
      projects: [...projects.values()].filter((row) => !row.deleted).map(({ syncSeq: _s, deleted: _d, ...row }) => row),
      cursor: seq,
    }), signal, false),
    async changes({ cursor: since }, signal) {
      changesOpen++;
      try {
        if (expireNext) {
          expireNext = false;
          count('커서 만료');
          pulledPages = 0;
          await respond('changes', `changes ${since} 만료`, () => null, signal);
          throw new SyncCursorExpiredError();
        }
        const delta = await respond('changes', `changes ${since}`, () => {
          const all = [...[...rows.values()].map((task) => ({ seq: task.syncSeq, task, project: undefined })),
            ...[...projects.values()].map((project) => ({ seq: project.syncSeq, task: undefined, project }))]
            .filter((item) => item.seq > since).sort((a, b) => a.seq - b.seq);
          const part = all.slice(0, cfg.page);
          return {
            tasks: part.flatMap(({ task }) => (task ? [{ ...task }] : [])),
            projects: part.flatMap(({ project }) => (project ? [{ ...project }] : [])),
            cursor: part.at(-1)?.seq ?? since,
            hasMore: all.length > part.length,
          };
        }, signal);
        const known = data.reportedVersions.get();
        if (delta.tasks.length + delta.projects.length === 0) count('빈 델타');
        else count(delta.tasks.some((row) => row.version > (known.get(row.id) ?? 0)) ? '모르던 업무가 든 델타' : '모르던 업무가 없는 델타');
        if (delta.projects.length > 0) count('프로젝트가 든 델타');
        if (delta.hasMore) { count('이어지는 쪽'); pulledPages++; } else pulledPages = 0;
        if (breakNext) {
          breakNext = false;
          count('반영하다 실패');
          const broken = { ...delta.projects[0], id: 'p1', color: 'blue' as const, syncSeq: 0, deleted: false, get name(): string { throw new Error('반영 실패'); } };
          return { ...delta, projects: [...delta.projects, broken as ProjectChange] };
        }
        return delta;
      } catch (error) {
        if (!(error instanceof SyncCursorExpiredError)) { count(pulledPages > 0 ? '쪽을 받은 뒤 실패' : '첫 쪽에서 실패'); pulledPages = 0; }
        throw error;
      } finally {
        changesOpen--;
      }
    },
    update: ({ id, patch }, signal) => { const early = draw('write', 2) === 0; return respond('write', `update ${id} ${JSON.stringify(patch)}`, () => { const row = bump(id, patch); signalAll(); return { task: row }; }, signal, !early); },
    create: (input, signal) => respond('write', `create ${input.id}`, () => {
      const row: TaskChange = { status: 'todo', ...input, version: 1, syncSeq: ++seq, deleted: false } as TaskChange;
      rows.set(input.id, row);
      signalAll();
      return { task: plain(row) };
    }, signal, draw('write', 2) === 0),
    remove: (id, signal) => respond('write', `remove ${id}`, () => { bump(id, { deleted: true }); signalAll(); return { id }; }, signal, draw('write', 2) === 0),
    createProject: (input, signal) => respond('write', `createProject ${input.id}`, () => {
      const syncSeq = ++seq;
      projects.set(input.id, { ...input, syncSeq, deleted: false });
      signalAll();
      return { project: { ...input }, syncSeq };
    }, signal, draw('write', 2) === 0),
    subscribe(listener) { note('subscribe'); listeners.add(listener); return () => { note('unsubscribe'); listeners.delete(listener); }; },
    summaries: (signal) => aggregate(respond('summaries', `summaries ${versionsNow()}`, () => ({
      projects: [...projects.values()].filter((row) => !row.deleted).map(({ syncSeq: _s, deleted: _d, ...row }) => ({
        ...row, totalCount: live().filter((one) => one.projectId === row.id).length, doneCount: live().filter((one) => one.projectId === row.id && one.status === 'done').length,
      })),
    }), signal)),
    insights: (input, signal) => aggregate(respond('insights', `insights ${input.days} ${versionsNow()}`, () => ({
      ...emptyInsights(input), overdue: { count: seq, tasks: live().filter((row) => row.date < '2026-09-16').map(plain) },
    }), signal)),
  };
  function aggregate<T>(answer: Promise<T>): Promise<T> {
    count('집계 요청');
    if (disposed) count('세션을 끝낸 뒤의 집계 요청');
    aggregatesOpen++;
    return answer.finally(() => { aggregatesOpen--; });
  }
  const watch = (name: string, promise: Promise<unknown>) => void promise.then(
    () => { note(`= ${name}`); count('성공한 일'); },
    (error: Error) => { note(`= ${name} ${error.name} ${error.message}`); count('실패한 일'); },
  );
  const first = live().filter((row) => matchesScope(row, week)).map(plain);
  const initial: TaskHydration = {
    userId: 'u1', cursor: 1, tasks: first, projects: [{ id: 'p1', name: 'p1', color: 'blue' }], scopes: [{ kind: 'projects' }, week],
    summaries: [{ id: 'p1', name: 'p1', color: 'blue', totalCount: 99, doneCount: 0 }],
  };
  if (cfg.seeded) count('SSR 값에서 시작');
  const data: ReturnType<typeof create> = create('u1', transport, { realtime: cfg.realtime, gcTime: cfg.gcTime, initial: cfg.seeded ? initial : undefined });
  const stops = new Map<string, () => void>();
  const enter = (name: string, start: () => () => void) => { if (!stops.has(name)) stops.set(name, start()); };
  const leave = (name: string) => { stops.get(name)?.(); stops.delete(name); };
  const versionsStop = data.reportedVersions.subscribe(() => note(`버전 ${versionsNow()}`));
  const syncStop = data.syncError.subscribe(() => note(`동기화 오류 ${String(data.syncError.get())}`));
  const summary = () => { const view = data.summaryView(); const sub = view.subscribeChanges((changes) => note(`집계 ${changes.map((c) => c.type)} ${JSON.stringify([...view.values()].map((r) => [r.id, r.totalCount, r.doneCount]))}`)); return () => sub.unsubscribe(); };
  const insight = (days: 7 | 28) => () => new QueryObserver(data.insights.client, data.insights.options({ today: '2026-09-16', days })).subscribe((result) => {
    const stale = (result.data?.overdue.tasks ?? []).filter(({ id, version }) => version < (data.reportedVersions.get().get(id) ?? 0)).map(({ id }) => id);
    note(`인사이트 ${days} ${result.status} ${result.fetchStatus} ${result.isRefetching} ${result.failureCount} ${result.data?.overdue.count} 잠금 ${stale}`);
  });
  const board = (scope: typeof week | typeof after) => () => { const view = data.taskView(scope); const sub = view.subscribeChanges(() => note(`업무 ${JSON.stringify([...view.values()].map((r) => [r.id, r.version, r.status]))}`)); return () => sub.unsubscribe(); };
  const toggle = (id: string) => (rows.get(id)?.status === 'done' ? 'todo' : 'done') as 'todo' | 'done';
  const act: Record<(typeof EVENTS)[number], () => void> = {
    done: () => { const id = `t${1 + draw('plan', 3)}`; watch(`done ${id}`, data.commands.setTaskStatus({ taskId: id, status: toggle(id) })); },
    rename: () => watch('rename', data.commands.renameTask({ taskId: 't2', title: `n${seq}` })),
    renameTwice: () => { watch('rename1', data.commands.renameTask({ taskId: 't1', title: 'a' })); watch('rename2', data.commands.renameTask({ taskId: 't1', title: 'b' })); },
    doneOutside: () => { const row = rows.get('old') as TaskChange; watch('doneOutside', data.commands.setTaskStatus({ taskId: 'old', status: toggle('old'), task: plain(row) })); },
    remove: () => { const id = `t${2 + draw('plan', 2)}`; watch(`remove ${id}`, data.commands.deleteTask({ taskId: id })); },
    create: () => { const id = `c${++made}`; watch(id, data.commands.createTask({ id, projectId: 'p1', title: id, date: '2026-09-18', startAt: '10:00', durationMin: 30 })); },
    project: () => { const id = `q${++made}`; watch(id, data.commands.createProject({ id, name: id, color: 'mint' })); },
    remote: () => { bump(`t${1 + draw('plan', 3)}`, { title: `r${seq}` }); signalAll(); },
    remoteOutside: () => { bump('old', { title: `r${seq}` }); signalAll(); },
    remoteDelete: () => { bump(`t${1 + draw('plan', 3)}`, { deleted: true }); signalAll(); },
    remoteProject: () => { const ids = [...projects.keys()]; const id = ids[draw('plan', ids.length)] as string; projects.set(id, { ...(projects.get(id) as ProjectChange), name: `r${seq}`, syncSeq: ++seq }); signalAll(); },
    remoteProjectNew: () => { const id = `o${++made}`; projects.set(id, { id, name: id, color: 'blue', syncSeq: ++seq, deleted: false }); signalAll(); },
    remoteBurst: () => { for (const id of ['t1', 't2', 't3', 'n1', 'old']) bump(id, { title: `b${seq}` }); signalAll(); },
    pull: () => watch('pull', data.pull()),
    signal: signalAll,
    expireOnce: () => { expireNext = true; signalAll(); },
    breakOnce: () => { breakNext = true; signalAll(); },
    summaryLeave: () => leave('summary'), summaryEnter: () => enter('summary', summary),
    insightsLeave: () => { leave('i28'); leave('i7'); }, insightsEnter: () => enter('i28', insight(28)), insights7: () => enter('i7', insight(7)),
    viewAfter: () => enter('after', board(after)), viewLeave: () => { leave('after'); leave('week'); }, viewEnter: () => enter('week', board(week)),
    preloadSummaries: () => watch('preloadSummaries', data.preloadSummaries()),
    hide: () => focusManager.setFocused(false), show: () => focusManager.setFocused(true),
    offline: () => onlineManager.setOnline(false), online: () => onlineManager.setOnline(true),
    failOn: () => { failing = true; }, failOff: () => { failing = false; },
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    count('도중에 세션을 끝냄');
    if (changesOpen > 0) count('이어받는 중에 세션을 끝냄');
    if (aggregatesOpen > 0) count('집계를 받는 중에 세션을 끝냄');
    note('세션 끝');
    watch('dispose', data.dispose());
  };
  enter('week', board(week));
  watch('preload', data.preload(week));
  if (mix(seed, 120) % 4 !== 0) enter('summary', summary);
  if (mix(seed, 121) % 4 !== 0) enter('i28', insight(28));
  const planned = 12 + draw('plan', 30);
  for (let i = 0; i < planned; i++) {
    const name = EVENTS[draw('plan', EVENTS.length)] as (typeof EVENTS)[number];
    at(draw('plan', cfg.span), () => {
      note(`* ${name}`);
      try { act[name](); } catch (error) { note(`! ${name} ${(error as Error).name} ${(error as Error).message}`); }
    });
  }
  if (cfg.disposeAt >= 0) at(cfg.disposeAt % (cfg.span * 2), dispose);
  let last = '';
  const probe = () => {
    let dehydrated: unknown;
    try { dehydrated = data.dehydrate(); } catch (error) { dehydrated = String(error); }
    const now = JSON.stringify([
      dehydrated, versionsNow(), data.summaryView().status, data.insights.client.isFetching(),
      data.insights.client.getQueryCache().getAll().map(({ queryKey, state }) => [queryKey, state.status, state.fetchStatus, state.isInvalidated, state.dataUpdateCount, state.errorUpdateCount]),
      vi.getTimerCount() - mine, listeners.size, focusManager.hasListeners(), onlineManager.hasListeners(), counters.get('random') ?? 0,
    ]);
    if (now !== last) { note(`상태 ${now}`); last = now; }
  };
  await flush();
  probe();
  const advance = async (until: number, steps: number) => {
    for (let i = 0; i < steps && vi.getTimerCount() > 0 && Date.now() - born < until; i++) {
      const before = Date.now();
      vi.advanceTimersToNextTimer();
      if (Date.now() === before && i % 5 === 4) vi.advanceTimersByTime(1);
      await flush();
      probe();
    }
  };
  await advance(45_000, 700);
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  failing = false;
  await flush();
  dispose();
  await flush();
  probe();
  for (const name of [...stops.keys()]) leave(name);
  versionsStop.unsubscribe();
  syncStop.unsubscribe();
  await flush();
  await advance(2_000_000, 200);
  const left = `타이머 ${vi.getTimerCount()} 구독 ${listeners.size} ${focusManager.hasListeners()} ${onlineManager.hasListeners()}`;
  note(left);
  vi.useRealTimers();
  vi.restoreAllMocks();
  await new Promise((resolve) => realImmediate(resolve));
  if (unhandled.length > 0) count('처리되지 않은 거절');
  for (const reason of unhandled) count(`거절: ${reason}`);
  if (process.env.LEAK) {
    const rest = [...open.values()];
    const more = `창 구독 ${(focusManager as unknown as { listeners: Set<unknown> }).listeners.size} 남은 ${rest.map((r) => r.slice(0, 500)).join(' ## ')}`;
    leakNote = `${more} 구독한 곳 ${focusBy.slice(-1)}`;
    focusBy = [];
  }
  const tail = trace.slice(trace.findIndex((line) => line.endsWith('세션 끝')));
  const again = tail.some((line) => /\* (summaryEnter|insightsEnter|insights7|viewEnter|viewAfter|preloadSummaries)$/.test(line));
  count(`끝낸 뒤 다시 구독 ${again} ${left}`);
  trace.push(`거절 ${JSON.stringify(unhandled.splice(0))}`);
  count('줄');
  return { trace, left };
}

it('비교', { timeout: 1_500_000 }, async () => {
  const create = IMPL === 'old'
    ? ((await import('@/entities/task/server-cache-old')).createTaskServerCache as unknown as typeof createTaskServerCache)
    : (await import('@/entities/task/server-cache')).createTaskServerCache;
  const out: string[] = [];
  let lines = 0;
  let leaks = 0;
  const lefts: Record<string, number> = {};
  const began = performance.now();
  for (let i = 0; i < N; i++) {
    const seed = Number(process.env.BASE ?? 0) + i * SHARDS + SHARD;
    if (process.env.PROGRESS) writeFileSync(process.env.PROGRESS, `${i} ${seed}`);
    const { trace, left } = await run(create, seed);
    lines += trace.length;
    lefts[left] = (lefts[left] ?? 0) + 1;
    if (process.env.LEAK && left.endsWith('true true')) { const cut = trace.findIndex((l) => l.endsWith('세션 끝')); const re = trace.slice(cut).some((l) => /\* (summaryEnter|insightsEnter|insights7|viewEnter|viewAfter|preloadSummaries)$/.test(l)); if (!re || leaks++ < 3) console.log(`LEAK ${seed} 다시구독=${re} ${left} ${leakNote}\nLEAK   앞 ${trace.slice(Math.max(0, cut - 12), cut + 30).map((l) => l.slice(0, 170)).join(' || ')}\nLEAK   끝 ${trace.slice(-5).map((l) => l.slice(0, 500)).join(' || ')}`); }
    if (process.env.LEFT && !left.startsWith('타이머 0')) console.log(`LEFT ${seed} ${left} || ${trace.slice(trace.findIndex((line) => line.endsWith('세션 끝'))).map((line) => line.slice(0, 260)).slice(0, 25).join(' || ')} ... ${trace.slice(-4).join(' || ').slice(0, 900)}`);
    out.push(`${seed} ${createHash('sha1').update(trace.join('\n')).digest('hex')}`);
    if (seed === DUMP) writeFileSync(`/tmp/dump-${IMPL}-${seed}.txt`, trace.join('\n'));
  }
  writeFileSync(process.env.OUT ?? `/tmp/rv-${IMPL}-${SHARD}.txt`, out.join('\n'));
  console.log(`RESULT ${IMPL} ${SHARD}/${SHARDS} ${JSON.stringify({ 순서: N, 줄: lines, 초: Math.round((performance.now() - began) / 1000), lefts, ...seenCounts })}`);
  expect(out.length).toBe(N);
});
