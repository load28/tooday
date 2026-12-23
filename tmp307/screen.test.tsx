// @vitest-environment jsdom
import { focusManager } from '@tanstack/react-query';
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import { act, render } from '@testing-library/react';
import { Component, type ReactNode, Suspense } from 'react';
import { it, vi } from 'vitest';
import { TaskServerCacheProvider, useTaskServerQueries } from '@/entities/task/context';
import { emptyInsights } from '@/entities/task/insights.fixture';
import type { createTaskServerCache } from '@/entities/task/server-cache';

const project = { id: 'p1', name: 'p1', color: 'blue' as const };
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
let renders = 0;
class Guard extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <i>오류 {this.state.error.message}</i> : this.props.children; }
}
function Projects({ extra }: { extra: number }) {
  renders++;
  const queries = useTaskServerQueries();
  const { data: projects } = useLiveSuspenseQuery(queries.projectView());
  const { data: rows } = useLiveSuspenseQuery(queries.summaryView());
  return <p>{extra} {projects.length} {rows.map((r) => r.totalCount).join()}</p>;
}
it('화면을 둔 채 세션을 끝낸다', { timeout: 60_000 }, async () => {
  const create = (process.env.IMPL === 'old' ? (await import('@/entities/task/server-cache-old')) : (await import('@/entities/task/server-cache'))).createTaskServerCache as unknown as typeof createTaskServerCache;
  for (const seeded of [true, false]) for (const rerender of [false, true]) {
    renders = 0;
    const asked: string[] = [];
    const data = create('u1', {
      snapshot: async (_s, signal) => { asked.push(`snapshot ${signal.aborted}`); return { tasks: [], projects: [project], cursor: 1 }; },
      changes: async () => ({ tasks: [], projects: [], cursor: 1, hasMore: false }),
      update: async () => { throw new Error(); }, create: async () => { throw new Error(); }, remove: async () => { throw new Error(); }, createProject: async () => { throw new Error(); },
      subscribe: () => () => {},
      summaries: async (signal) => { asked.push(`summaries ${signal.aborted}`); return { projects: [{ ...project, totalCount: 7, doneCount: 0 }] }; },
      insights: async (input) => emptyInsights(input),
    }, seeded ? { realtime: true, initial: { userId: 'u1', cursor: 1, tasks: [], projects: [project], scopes: [{ kind: 'projects' }], summaries: [{ ...project, totalCount: 99, doneCount: 0 }] }, gcTime: 1500 } : { realtime: true, gcTime: 1500 });
    await data.preload({ kind: 'projects' });
    await data.preloadSummaries();
    const ui = (extra: number) => <Guard><Suspense fallback={<b>기다림</b>}><TaskServerCacheProvider cache={data}><Projects extra={extra} /></TaskServerCacheProvider></Suspense></Guard>;
    const view = render(ui(0));
    await wait(30);
    const seen = [view.container.textContent, renders];
    const long = new Map<unknown, number>();
    const set = globalThis.setTimeout; const clear = globalThis.clearTimeout;
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: []) => { const id = set(() => { long.delete(id); fn(); }, ms, ...rest); if ((ms ?? 0) >= 1000) long.set(id, ms ?? 0); return id; }) as never;
    globalThis.clearTimeout = ((id: never) => { long.delete(id); clear(id); }) as never;
    const n = asked.length;
    await act(async () => { await data.dispose(); });
    seen.push(view.container.textContent, renders);
    await wait(30);
    seen.push(view.container.textContent, renders);
    if (rerender) { await act(async () => view.rerender(ui(1))); await wait(30); seen.push(view.container.textContent, renders); }
    const during = `${data.summaryView().status} 구독 ${data.summaryView().subscriberCount} 창 ${focusManager.hasListeners()} 긴 타이머 ${[...long.values()]}`;
    view.unmount();
    await wait(50);
    console.log(`SCREEN ${process.env.IMPL} seeded=${seeded} rerender=${rerender} 화면 ${JSON.stringify(seen)} 끝낸 뒤 요청 ${JSON.stringify(asked.slice(n))} | 있는 동안 ${during} | 떠난 뒤 긴 타이머 ${[...long.values()].map((ms) => Math.round(ms))} 창 ${focusManager.hasListeners()}`);
    await new Promise((r) => set(r, 3500));
    console.log(`SCREEN   보관 시간이 지난 뒤 긴 타이머 ${[...long.values()]} 창 ${focusManager.hasListeners()}`);
    globalThis.setTimeout = set; globalThis.clearTimeout = clear;
  }
  vi.restoreAllMocks();
});
