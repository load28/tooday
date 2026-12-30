// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Task } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { emptyInsights } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { TodayDateNavigationStoreProvider } from '@/features/today/date-navigation-store';
import { TodayScreen } from '@/features/today/today-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
afterEach(cleanup);
const T = '2026-09-16';
const task = (id: string): Task => ({ id, projectId: null, title: id, date: T, startAt: '09:00', durationMin: 30, status: 'todo', version: 1 });
function setup() {
  const answers = new Map<string, { ok(): void; fail(): void }>();
  const transport = {
    snapshot: async () => ({ tasks: [task('A'), task('B')], projects: [], cursor: 1 }),
    changes: async () => ({ tasks: [], projects: [], cursor: 1, hasMore: false }),
    update: ({ id, patch }: any) => new Promise((resolve, reject) => answers.set(id, { ok: () => resolve({ task: { ...task(id), ...patch, version: 2 } }), fail: () => reject(new Error('503')) })),
    create: vi.fn(), remove: vi.fn(), createProject: vi.fn(), subscribe: () => () => {}, summaries: async () => ({ projects: [] }), insights: async () => emptyInsights({ today: T, days: 28 }),
  } as unknown as TaskTransport;
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  render(<I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}><TaskServerCacheProvider cache={cache}><TodayDateNavigationStoreProvider><Suspense fallback={null}><TodayScreen today={T} /></Suspense></TodayDateNavigationStoreProvider></TaskServerCacheProvider></I18nProvider>);
  return { answers };
}
const boxes = () => screen.getAllByRole('button', { name: getDictionary('ko').today.toggleDone });
const pressed = () => boxes().map((b) => b.getAttribute('aria-pressed')).join();
const order = async (steps: string[]) => {
  const { answers } = setup();
  await waitFor(() => expect(boxes()).toHaveLength(2));
  for (const s of steps) {
    const [what, id] = s.split(' ') as [string, string];
    if (what === 'press') { await act(async () => { fireEvent.click(boxes()[id === 'A' ? 0 : 1]!); }); await waitFor(() => expect(answers.has(id)).toBe(true)); }
    else await act(async () => { answers.get(id)![what as 'ok' | 'fail'](); await new Promise((r) => setTimeout(r, 30)); });
  }
  return { pressed: pressed(), alert: screen.queryAllByRole('alert').length };
};
it.each([['press A', 'fail A'], ['press A', 'press B', 'fail A', 'ok B'], ['press A', 'press B', 'ok B', 'fail A'], ['press A', 'press B', 'ok A', 'fail B'], ['press A', 'fail A', 'press B', 'ok B']])('%s %s %s %s', async (...steps) => {
  console.log('REPRO', steps.join(' > '), JSON.stringify(await order(steps.filter(Boolean))));
});
