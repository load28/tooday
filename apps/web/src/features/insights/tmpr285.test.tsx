// @vitest-environment jsdom
import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Project, Task } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { emptyInsights } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { InsightsScreen } from '@/features/insights/insights-screen';
import { InsightsScreenStoreProvider } from '@/features/insights/insights-screen-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
const NOW = new Date(2026, 8, 16, 12).getTime();
const TODAY = '2026-09-16';
const project: Project = { id: 'p1', name: '앱', color: 'blue' };
const old: Task = { id: 'old', projectId: 'p1', title: '밀린 일', date: '2026-09-01', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const step = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function open(healthy = true) {
  let row = old;
  const server = { healthy, reads: 0 };
  const update = vi.fn(async ({ patch }: { id: string; patch: Partial<Task> }) => {
    row = { ...row, ...patch, version: row.version + 1 } as Task;
    return { task: row };
  });
  const transport = {
    snapshot: async () => ({ tasks: [], projects: [project], cursor: 1 }),
    changes: async () => ({ tasks: [], projects: [], cursor: 1, hasMore: false }),
    update,
    create: vi.fn(),
    remove: vi.fn(),
    createProject: vi.fn(),
    subscribe: () => () => {},
    summaries: async () => ({ projects: [] }),
    insights: async () => {
      server.reads++;
      if (!server.healthy) throw new Error('503');
      const tasks = row.status !== 'done' && row.date < TODAY ? [row] : [];
      return { ...emptyInsights({ today: TODAY, days: 28 }), overdue: { count: tasks.length, tasks } };
    },
  } as unknown as TaskTransport;
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>
      <TaskServerCacheProvider cache={cache}>
        <InsightsScreenStoreProvider>
          <Suspense fallback={null}>
            <InsightsScreen now={NOW} />
          </Suspense>
        </InsightsScreenStoreProvider>
      </TaskServerCacheProvider>
    </I18nProvider>,
  );
  await step(50);
  await step(50);
  return { cache, server, update, row: () => row };
}
const button = (name: RegExp) => screen.queryByRole('button', { name }) as HTMLButtonElement | null;
const move = () => button(/오늘로/);
const done = () => button(/^완료로 표시$/);
const state = () =>
  `alert=${screen.queryByRole('alert') !== null} move=${move() ? (move()?.disabled ? 'locked' : 'OPEN') : 'none'} done=${done() ? (done()?.disabled ? 'locked' : 'OPEN') : 'none'}`;

for (const [away, set] of [
  ['hidden', (here: boolean) => focusManager.setFocused(here)],
  ['offline', (here: boolean) => onlineManager.setOnline(here)],
] as const) {
  it(`row lock after ${away}`, async () => {
    const { cache, server, update, row } = await open();
    const log = (at: string) => console.log(`RESULT lock/${away} ${at}: ${state()} reads=${server.reads} server=${row().status},${row().date}`);
    log('loaded');
    server.healthy = false;
    const button1 = done();
    if (button1) fireEvent.click(button1);
    await step(100);
    log('completed, insights 503');
    await step(20_000);
    log('+20s');
    act(() => set(false));
    await step(40_000);
    log('away 40s');
    act(() => set(true));
    await step(100);
    log('back, still 503');
    await step(30_000);
    log('back +30s, still 503');
    const again = move();
    if (again && !again.disabled) {
      fireEvent.click(again);
      await step(100);
      log('pressed the other button');
    }
    console.log(`RESULT lock/${away} writes=${JSON.stringify(update.mock.calls.map(([input]) => input.patch))}`);
    server.healthy = true;
    await step(31_000);
    log('server back +31s');
    await cache.dispose();
  });
}

it('html', async () => {
  const { cache, server } = await open();
  const before = document.body.innerHTML;
  server.healthy = false;
  await act(async () => cache.insights.invalidate());
  await step(60_000);
  console.log('RESULT html same while retrying:', document.body.innerHTML === before, 'reads', server.reads, state());
  await cache.dispose();
});
it('first read', async () => {
  const { cache, server } = await open(false);
  const text = document.body.textContent;
  await step(5 * 60_000);
  console.log('RESULT first read: reads', server.reads, state(), text);
  server.healthy = true;
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
  await step(100);
  console.log('RESULT first read: pressed retry', server.reads, state());
  expect(true).toBe(true);
  await cache.dispose();
});
