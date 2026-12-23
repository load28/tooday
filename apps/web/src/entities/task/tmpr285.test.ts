import { QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';

const step = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
type Gate = (kind: 's' | 'i') => Promise<number>;
function wire(gate: Gate) {
  const { transport } = createOnlineOnlyTransport();
  const open = { s: 0, i: 0 };
  const stats = { s: 0, i: 0, maxS: 0, maxI: 0, at: { s: [] as number[], i: [] as number[] } };
  const read = async (kind: 's' | 'i') => {
    stats[kind]++;
    stats.at[kind].push(Date.now());
    open[kind]++;
    stats.maxS = Math.max(stats.maxS, open.s);
    stats.maxI = Math.max(stats.maxI, open.i);
    try {
      return await gate(kind);
    } finally {
      open[kind]--;
    }
  };
  // 신호를 일부러 무시해, 취소된 요청의 답이 늦게 와도 화면에 닿지 않는지 본다
  transport.summaries = async () => ({ projects: [{ ...project, totalCount: 99, doneCount: await read('s') }] });
  transport.insights = async () => ({ ...EMPTY_INSIGHTS, summary: { ...EMPTY_INSIGHTS.summary, doneCount: await read('i') } });
  return { transport, stats };
}
async function watch(data: TaskServerCache) {
  void data.preload({ kind: 'projects' });
  await step(0);
  const view = data.summaryView();
  const a = view.subscribeChanges(() => {});
  const o = new QueryObserver(data.insights.client, data.insights.options({ today: '2026-09-16', days: 7 }));
  const seen: string[] = [];
  const show = () => `${[...view.values()][0]?.doneCount}/${o.getCurrentResult().data?.summary.doneCount}`;
  const b = o.subscribe(() => seen.push(show()));
  await step(0);
  return { show, seen, leave: () => (a.unsubscribe(), b()) };
}
const change = (data: TaskServerCache) => Promise.all([data.commands.setTaskStatus({ taskId: 't1', status: 'done', task }), step(0)]);

it('load', async () => {
  const TABS = 60;
  const server = { healthy: true };
  const tabs = [];
  for (let n = 0; n < TABS; n++) {
    const { transport, stats } = wire(async () => {
      await new Promise((r) => setTimeout(r, 50));
      if (!server.healthy) throw new Error('503');
      return 0;
    });
    const data = createTaskServerCache(`u${n}`, transport, { realtime: false });
    const screen = await watch(data);
    await step(60);
    tabs.push({ data, stats, screen });
  }
  server.healthy = false;
  const start = Date.now();
  await Promise.all([...tabs.map((tab) => tab.data.commands.setTaskStatus({ taskId: 't1', status: 'done', task })), step(0)]);
  await step(30 * 60_000);
  for (const kind of ['s', 'i'] as const) {
    const at = tabs.flatMap((tab) => tab.stats.at[kind]).map((t) => (t - start) / 1000).filter((t) => t >= 0);
    const within = (from: number, to: number) => at.filter((t) => t >= from && t < to).length / TABS;
    const later = (30 * 60 - 60) / within(60, 1800);
    const perSecond = new Map<number, number>();
    for (const t of at.filter((t) => t >= 60)) perSecond.set(Math.floor(t), (perSecond.get(Math.floor(t)) ?? 0) + 1);
    console.log(`RESULT load ${kind}: first minute ${within(0, 60).toFixed(1)} per tab, after that one per ${later.toFixed(1)}s, busiest second ${Math.max(0, ...perSecond.values())} of ${TABS} tabs`);
  }
  console.log('RESULT load max open per tab', Math.max(...tabs.map((t) => t.stats.maxS)), Math.max(...tabs.map((t) => t.stats.maxI)));
  server.healthy = true;
  const back = Date.now();
  await step(31_000);
  console.log('RESULT load recovery: slowest', Math.max(...tabs.flatMap((t) => [t.stats.at.s.at(-1), t.stats.at.i.at(-1)]).map((t) => ((t ?? 0) - back) / 1000)).toFixed(1), 's');
  const total = () => tabs.reduce((sum, t) => sum + t.stats.s + t.stats.i, 0);
  const settled = total();
  await step(10 * 60_000);
  console.log('RESULT load after recovery', total() - settled);
  await Promise.all(tabs.map((tab) => tab.data.dispose()));
}, 120_000);

it('changes during outage', async () => {
  const server = { healthy: true };
  const { transport, stats } = wire(async () => {
    await new Promise((r) => setTimeout(r, 200));
    if (!server.healthy) throw new Error('503');
    return 0;
  });
  const data = createTaskServerCache('u1', transport, { realtime: false });
  await watch(data);
  await step(1000);
  server.healthy = false;
  const before = { s: stats.s, i: stats.i };
  for (let n = 0; n < 30; n++) {
    void data.commands.setTaskStatus({ taskId: 't1', status: n % 2 ? 'todo' : 'done', task });
    await step(2000);
  }
  console.log('RESULT 30 changes in 60s:', stats.s - before.s, stats.i - before.i, 'max open', stats.maxS, stats.maxI);
  await step(60_000);
  const mid = { s: stats.s, i: stats.i };
  await step(10 * 60_000);
  console.log('RESULT next 10 min:', stats.s - mid.s, stats.i - mid.i);
  await data.dispose();
  console.log('RESULT timers left after dispose', vi.getTimerCount());
});

it('waiting retry is dropped when a new change comes', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(1);
  const server = { healthy: true, done: 0 };
  const { transport, stats } = wire(async () => {
    if (!server.healthy) throw new Error('503');
    return server.done;
  });
  const data = createTaskServerCache('u1', transport, { realtime: false });
  const screen = await watch(data);
  server.healthy = false;
  await change(data);
  await step(46_000);
  server.healthy = true;
  server.done = 5;
  const before = `${stats.s},${stats.i}`;
  await change(data);
  console.log('RESULT new change while waiting:', before, '->', `${stats.s},${stats.i}`, screen.show());
  await step(60_000);
  console.log('RESULT +60s', `${stats.s},${stats.i}`);
  await data.dispose();
});

it('late old answer', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  let mode: 'ok' | 'fail' | 'slow' = 'ok';
  let value = 0;
  const { transport } = wire(async () => {
    const mine = value;
    if (mode === 'fail') throw new Error('503');
    if (mode === 'slow') await new Promise((r) => setTimeout(r, 5000));
    return mine;
  });
  const data = createTaskServerCache('u1', transport, { realtime: false });
  const screen = await watch(data);
  mode = 'slow';
  let first = true;
  const insights = transport.insights;
  const summaries = transport.summaries;
  let failS = true;
  let failI = true;
  transport.insights = async (...args) => { if (failI) { failI = false; throw new Error('503'); } return insights(...args); };
  transport.summaries = async (...args) => { if (failS) { failS = false; throw new Error('503'); } return summaries(...args); };
  value = 1;
  await change(data); // 실패 -> 바로 재시도(느림, 답은 1)
  await step(1000);
  console.log('RESULT late: retry in flight', screen.show(), failS, failI, first);
  first = false;
  mode = 'ok';
  value = 2;
  await change(data);
  await step(0);
  console.log('RESULT late: after new change', screen.show());
  await step(10_000);
  console.log('RESULT late: old answer landed', screen.show(), 'seen', screen.seen.join(' '));
  await data.dispose();
});

it('user switch', async () => {
  const server = { healthy: true };
  const { transport, stats } = wire(async () => {
    if (!server.healthy) throw new Error('503');
    return 7;
  });
  const session = createTaskCacheSession(transport, false);
  const one = await watch(session.get('u1'));
  server.healthy = false;
  await change(session.get('u1'));
  await step(20_000);
  const before = `${stats.s},${stats.i}`;
  const two = session.get('u2');
  await step(10 * 60_000);
  console.log('RESULT switch: u1 requests after switch', before, '->', `${stats.s},${stats.i}`, 'u2 sees', two.summaryView().size, two.insights.client.getQueryCache().getAll().length, 'timers', vi.getTimerCount());
  one.leave();
  await session.clear();
  console.log('RESULT switch: timers after clear', vi.getTimerCount());
});

it('hydrated', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(1);
  const server = { healthy: false };
  const { transport, stats } = wire(async () => {
    if (!server.healthy) throw new Error('503');
    return 3;
  });
  const data = createTaskServerCache('u1', transport, {
    realtime: false,
    initial: { userId: 'u1', cursor: 1, tasks: [], projects: [project], scopes: [{ kind: 'projects' }], summaries: [{ ...project, totalCount: 9, doneCount: 1 }] },
  });
  const screen = await watch(data);
  console.log('RESULT hydrated: shown', screen.show(), stats.s, stats.i);
  await change(data);
  await step(10_000);
  console.log('RESULT hydrated: outage', screen.show(), stats.s, stats.i);
  server.healthy = true;
  await step(31_000);
  console.log('RESULT hydrated: back', screen.show(), stats.s, stats.i);
  await data.dispose();
});
