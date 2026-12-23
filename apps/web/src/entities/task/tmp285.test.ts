import { focusManager, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(1);
});
afterEach(() => {
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const step = (ms: number) => vi.advanceTimersByTimeAsync(ms);
async function open() {
  const { transport } = createOnlineOnlyTransport();
  const server = { healthy: true, done: 0, summaries: 0, insights: 0 };
  transport.summaries = async () => {
    server.summaries++;
    if (!server.healthy) throw new Error('503');
    return { projects: [{ ...project, totalCount: 9, doneCount: server.done }] };
  };
  transport.insights = async () => {
    server.insights++;
    if (!server.healthy) throw new Error('503');
    return { ...EMPTY_INSIGHTS, summary: { ...EMPTY_INSIGHTS.summary, doneCount: server.done } };
  };
  const data = createTaskServerCache('u1', transport, { realtime: false });
  void data.preload({ kind: 'projects' });
  await step(0);
  const enter = () => {
    const view = data.summaryView();
    const a = view.subscribeChanges(() => {});
    const o = new QueryObserver(data.insights.client, data.insights.options({ today: '2026-09-16', days: 7 }));
    const b = o.subscribe(() => {});
    return { counts: () => `${[...data.summaryView().values()][0]?.doneCount}/${o.getCurrentResult().data?.summary.doneCount} ${o.getCurrentResult().status} fetching=${o.getCurrentResult().fetchStatus}`, leave: () => { a.unsubscribe(); b(); } };
  };
  const complete = async () => {
    server.done += 1;
    await Promise.all([data.commands.setTaskStatus({ taskId: 't1', status: 'done', task }), step(0)]);
    await step(0);
  };
  const calls = () => `summaries=${server.summaries} insights=${server.insights}`;
  return { data, server, enter, complete, calls };
}
it('leave', async () => {
  const { data, server, enter, complete, calls } = await open();
  const screen = enter();
  await step(0);
  server.healthy = false;
  await complete();
  console.log('RESULT leave: before', calls(), screen.counts());
  screen.leave();
  for (const min of [1, 2, 3, 4, 5, 6, 8, 10, 11, 15, 20]) {
    await step(min * 60_000 - (Date.now() - t0(data)));
    console.log(`RESULT leave: ${min}min`, calls());
  }
  server.healthy = true;
  const again = enter();
  await step(0);
  console.log('RESULT reenter after 20min', calls(), again.counts());
  await data.dispose();
});
const starts = new WeakMap<object, number>();
function t0(key: object) {
  if (!starts.has(key)) starts.set(key, Date.now());
  return starts.get(key) as number;
}
it('leave briefly', async () => {
  const { data, server, enter, complete, calls } = await open();
  const screen = enter();
  await step(0);
  server.healthy = false;
  await complete();
  screen.leave();
  await step(60_000);
  server.healthy = true;
  console.log('RESULT brief: left 1min', calls());
  const again = enter();
  await step(0);
  console.log('RESULT brief: reenter +0', calls(), again.counts());
  await step(30_000);
  console.log('RESULT brief: reenter +30s', calls(), again.counts());
  await data.dispose();
});
it('focus while waiting', async () => {
  const { data, server, enter, complete, calls } = await open();
  const screen = enter();
  await step(0);
  server.healthy = false;
  await complete();
  await step(46_000);
  server.healthy = true;
  console.log('RESULT focus: before', calls(), screen.counts());
  focusManager.setFocused(false);
  await step(1000);
  focusManager.setFocused(true);
  await step(0);
  console.log('RESULT focus: +0', calls(), screen.counts());
  for (const s of [10, 20, 30]) {
    await step(10_000);
    console.log(`RESULT focus: +${s}s`, calls(), screen.counts());
  }
  await data.dispose();
});
