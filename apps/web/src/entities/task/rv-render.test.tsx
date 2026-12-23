// @vitest-environment jsdom
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import { Profiler, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TaskServerCacheProvider, useTaskServerQueries } from '@/entities/task/context';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache as createNew } from '@/entities/task/server-cache';
import { createTaskServerCache as createOld } from '@/entities/task/server-cache-old';
import { SyncErrorNotice } from '@/features/sync/sync-error-notice';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const macro = () => new Promise<void>((resolve) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); resolve(); }; c.port2.postMessage(0); });
function Rows() {
  const { data } = useLiveSuspenseQuery(useTaskServerQueries().taskView(week));
  return <p>{data.length} rows</p>;
}
async function trace(create: typeof createNew, end: 'dispose' | 'recover' | 'render') {
  let flip = (_: boolean) => {};
  function Switch() {
    const [on, set] = useState(false);
    flip = set;
    if (on && !ended) ended = data.dispose();
    return null;
  }
  let ended: Promise<void> | undefined;
  const unused = async (): Promise<never> => { throw new Error('unused'); };
  let fail = true;
  let signal = () => {};
  const transport: TaskTransport = {
    snapshot: async () => ({ tasks: [{ id: 't1', projectId: null, title: 'a', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 }], projects: [], cursor: 1 }),
    changes: async () => {
      if (fail) throw new Error('fail');
      return { tasks: [{ id: 't2', projectId: null, title: 'b', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1, syncSeq: 2, deleted: false }], projects: [], cursor: 2, hasMore: false };
    },
    subscribe: (next) => { signal = next; return () => {}; },
    summaries: async () => ({ projects: [] }), insights: async () => EMPTY_INSIGHTS,
    update: unused, create: unused, remove: unused, createProject: unused,
  };
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  await Promise.resolve();
  const data = create('u1', transport, { realtime: true });
  await data.preload(week);
  const box = document.createElement('div');
  document.body.append(box);
  const root = createRoot(box);
  let commits = 0;
  root.render(
    <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}><Profiler id="app" onRender={() => { commits++; }}>
      <Switch />
      <TaskServerCacheProvider cache={data}>
        <Suspense fallback={<p>loading</p>}><Rows /></Suspense>
        <SyncErrorNotice />
      </TaskServerCacheProvider>
    </Profiler></I18nProvider>,
  );
  for (let i = 0; i < 20; i++) await macro();
  const shown = box.textContent;
  commits = 0;
  if (end === 'dispose') ended = data.dispose();
  else if (end === 'render') flip(true);
  else { fail = false; signal(); }
  const micro: string[] = [`sync:${box.textContent}`];
  for (let i = 1; i <= 80; i++) {
    await Promise.resolve();
    const line = box.textContent ?? '';
    if (!micro.at(-1)?.endsWith(`:${line}`)) micro.push(`${i}:${line}`);
  }
  const frames: string[] = [];
  for (let i = 0; i < 12; i++) { await macro(); frames.push(box.textContent ?? ''); }
  await ended;
  const result = { shown, micro, frames: [...new Set(frames)], commits, console: logged.mock.calls.map((call) => String(call[0]).slice(0, 120)) };
  logged.mockRestore();
  root.unmount();
  await data.dispose();
  return result;
}
it('오류 표시가 지워지는 때', async () => {
  for (const end of ['dispose', 'recover', 'render'] as const)
    for (const [name, create] of [['old', createOld as unknown as typeof createNew], ['new', createNew]] as const)
      console.log(`RENDER ${end} ${name} ${JSON.stringify(await trace(create, end))}`);
  expect(true).toBe(true);
});
