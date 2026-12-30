// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Task } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { TodayDateNavigationStoreProvider } from '@/features/today/date-navigation-store';
import { TodayScreen } from '@/features/today/today-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));

const TODAY = '2026-09-16';
const dictionary = getDictionary('ko');
const settle = () => act(() => vi.advanceTimersByTimeAsync(100));

type Row = 'A' | 'B';
type Save = { id: string; succeed: () => void; fail: () => void };
type Step = `${'press' | 'succeed' | 'fail'} ${Row}`;

const caches: TaskServerCache[] = [];

async function open() {
  const rows = new Map<string, Task>(['A', 'B'].map((id) => [id, { ...task, id, title: id, date: TODAY }]));
  const saves: Save[] = [];
  const { transport } = createOnlineOnlyTransport();
  transport.snapshot = async () => ({ tasks: [...rows.values()], projects: [], cursor: 1 });
  transport.update = async ({ id, patch }) => {
    const answer = Promise.withResolvers<void>();
    saves.push({ id, succeed: answer.resolve, fail: () => answer.reject(new Error('503')) });
    await answer.promise;
    const row = rows.get(id) as Task;
    const saved = { ...row, ...patch, version: row.version + 1 };
    rows.set(id, saved);
    return { task: saved };
  };
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  caches.push(cache);
  render(
    <I18nProvider value={{ locale: 'ko', dictionary }}>
      <TaskServerCacheProvider cache={cache}>
        <TodayDateNavigationStoreProvider>
          <Suspense fallback={null}>
            <TodayScreen today={TODAY} />
          </Suspense>
        </TodayDateNavigationStoreProvider>
      </TaskServerCacheProvider>
    </I18nProvider>,
  );
  await settle();
  return saves;
}

const checks = () => screen.getAllByRole('button', { name: dictionary.today.toggleDone });
const isDone = (button: HTMLElement | undefined) => button?.getAttribute('aria-pressed') === 'true';

async function shownAfter(steps: Step[]) {
  const saves = await open();
  for (const step of steps) {
    const [what, id] = step.split(' ') as ['press' | 'succeed' | 'fail', Row];
    if (what === 'press') {
      fireEvent.click(checks()[id === 'A' ? 0 : 1] as HTMLElement);
    } else {
      const [save] = saves.splice(
        saves.findIndex((sent) => sent.id === id),
        1,
      );
      save?.[what]();
    }
    await settle();
  }
  expect(saves).toEqual([]);
  const [a, b] = checks();
  return { A: isDone(a), B: isDone(b), alerted: screen.queryByRole('alert') !== null };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(async () => {
  cleanup();
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
  vi.useRealTimers();
});

describe('오늘 화면의 체크 저장 실패 (T378)', () => {
  it.each<{ name: string; steps: Step[]; shown: Awaited<ReturnType<typeof shownAfter>> }>([
    { name: '하나만 누르고 실패하면 알린다', steps: ['press A', 'fail A'], shown: { A: false, B: false, alerted: true } },
    {
      name: '실패한 뒤 다른 업무가 성공해도 알림이 남는다',
      steps: ['press A', 'press B', 'fail A', 'succeed B'],
      shown: { A: false, B: true, alerted: true },
    },
    {
      name: '다른 업무가 성공한 뒤에 실패해도 알린다',
      steps: ['press A', 'press B', 'succeed B', 'fail A'],
      shown: { A: false, B: true, alerted: true },
    },
    {
      name: '나중에 누른 업무가 실패하면 알린다',
      steps: ['press A', 'press B', 'succeed A', 'fail B'],
      shown: { A: true, B: false, alerted: true },
    },
    {
      name: '새로 누르면 앞의 알림을 내린다',
      steps: ['press A', 'fail A', 'press B', 'succeed B'],
      shown: { A: false, B: true, alerted: false },
    },
    {
      name: '다른 저장이 도는 중에 새로 눌러도 앞의 알림을 내린다',
      steps: ['press A', 'press B', 'fail A', 'press A', 'succeed B', 'succeed A'],
      shown: { A: true, B: true, alerted: false },
    },
    {
      name: '모두 성공하면 알리지 않는다',
      steps: ['press A', 'press B', 'succeed A', 'succeed B'],
      shown: { A: true, B: true, alerted: false },
    },
    {
      name: '같은 업무를 다시 눌러 나중 것이 저장되면, 앞의 실패는 알리지 않는다',
      steps: ['press A', 'press A', 'fail A', 'succeed A'],
      shown: { A: false, B: false, alerted: false },
    },
    {
      name: '같은 업무를 다시 누른 것이 실패하면 알린다',
      steps: ['press A', 'press A', 'succeed A', 'fail A'],
      shown: { A: true, B: false, alerted: true },
    },
  ])('$name', async ({ steps, shown }) => {
    expect(await shownAfter(steps)).toEqual(shown);
  });
});
