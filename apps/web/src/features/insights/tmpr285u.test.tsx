// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Task, TaskChange } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { InsightsScreen } from '@/features/insights/insights-screen';
import { InsightsScreenStoreProvider } from '@/features/insights/insights-screen-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));
const NOW = new Date(2026, 8, 16, 12).getTime();
const step = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(Math, 'random').mockReturnValue(1);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const button = (name: RegExp) => screen.queryByRole('button', { name }) as HTMLButtonElement | null;
const state = () => {
  const move = button(/오늘로/);
  return move ? (move.disabled ? 'locked' : 'OPEN') : 'none';
};
for (const how of ['other device', 'lost answer', 'late answer after newer delta'] as const) {
  it(how, async () => {
    let cursor = 1;
    let row = { ...task, id: 'old', title: '밀린 일', date: '2026-09-01', syncSeq: 1, deleted: false } as TaskChange;
    const write = (patch: object) => {
      row = { ...row, ...patch, version: row.version + 1, syncSeq: ++cursor } as TaskChange;
      return { ...row };
    };
    const { transport } = createOnlineOnlyTransport();
    const server = { ok: true, signal: () => {} };
    const writes: object[] = [];
    transport.snapshot = async () => ({ tasks: [], projects: [project], cursor });
    transport.subscribe = (listener) => {
      server.signal = listener;
      return () => {};
    };
    transport.changes = async ({ cursor: since }) => ({ tasks: row.syncSeq > since ? [row] : [], projects: [], cursor, hasMore: false });
    transport.update = async ({ patch }) => {
      writes.push(patch);
      const { syncSeq: _s, deleted: _d, ...saved } = write(patch);
      if (how === 'lost answer' && writes.length === 1) throw new Error('network');
      if (how === 'late answer after newer delta') await new Promise((r) => setTimeout(r, 2000));
      return { task: saved as Task };
    };
    transport.insights = async (input) => {
      if (!server.ok) throw new Error('503');
      const tasks = row.status !== 'done' && row.date < '2026-09-16' ? [row as Task] : [];
      return { ...emptyInsights(input), overdue: { count: tasks.length, tasks } };
    };
    const cache = createTaskServerCache('u1', transport, { realtime: true });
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
    const seen = [state()];
    server.ok = false;
    if (how === 'other device') write({ status: 'done' });
    else fireEvent.click(button(/^완료로 표시$/) as HTMLButtonElement);
    await step(100);
    if (how === 'late answer after newer delta') write({ title: '밀린 일' });
    act(() => server.signal());
    await step(100);
    seen.push(state());
    await step(31_000);
    seen.push(state());
    server.ok = true;
    await step(31_000);
    seen.push(state());
    console.log(`RESULT ui ${how}: ${seen.join(' -> ')} writes=${JSON.stringify(writes)}`);
    await cache.dispose();
  });
}
