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
  const server = { healthy: true, done: 0, delay: 0, summaries: 0, insights: 0 };
  transport.summaries = async () => {
    server.summaries++;
    if (server.delay) await new Promise((r) => setTimeout(r, server.delay));
    if (!server.healthy) throw new Error('503');
    return { projects: [{ ...project, totalCount: 9, doneCount: server.done }] };
  };
  transport.insights = async () => {
    server.insights++;
    if (server.delay) await new Promise((r) => setTimeout(r, server.delay));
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
it.each([['watching', false], ['left', true]] as const)('logout while a request is open: %s', async (name, left) => {
  const { data, server, enter, complete, calls } = await open();
  const screen = enter();
  await step(0);
  server.healthy = false;
  server.delay = 5000;
  await complete();
  await step(1000);
  if (left) screen.leave();
  const before = calls();
  await data.dispose();
  await step(20 * 60_000);
  console.log(`RESULT logout ${name}:`, before, '->', calls());
});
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
