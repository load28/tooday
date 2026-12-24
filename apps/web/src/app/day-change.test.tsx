// @vitest-environment jsdom
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type Task, TRPC_ENDPOINT, type User } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { task } from '@/entities/task/offline.fixture';
import { getRouter } from '@/router';
import { getDictionary, resolveLocale } from '@/shared/i18n';

vi.mock('@tanstack/react-devtools', () => ({ TanStackDevtools: () => null }));
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const t = getDictionary(resolveLocale(undefined));
const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const HOUR = 60 * 60_000;
const WED_16 = '9월 16일 수요일';
const THU_17 = '9월 17일 목요일';
const NEXT_MONDAY: Task = { ...task, id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b', title: '월요일 회의', date: '2026-09-21' };

const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  cleanup();
  for (const clean of cleanups.splice(0)) await clean();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const step = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
async function stepUntil<T>(read: () => T | null): Promise<T> {
  for (let tries = 0; tries < 200 && read() === null; tries += 1) await step(10);
  const found = read();
  if (found === null) throw new Error(`2초가 지나도 보이지 않는다: ${read}`);
  return found;
}

function createBff() {
  const saved: Task[] = [NEXT_MONDAY];
  const asked: { procedure: string; input: Record<string, unknown> }[] = [];
  const state = { online: true, losesAnswers: false, failsInsights: false };
  const answer = (procedure: string, input: Record<string, unknown>): object => {
    switch (procedure) {
      case 'auth.getCurrentUser':
        return { user: USER };
      case 'task.snapshot': {
        const { from, to } = input as { from?: string; to?: string };
        return { tasks: from && to ? saved.filter(({ date }) => from <= date && date <= to) : [], projects: [], cursor: 1 };
      }
      case 'task.changes':
        return { tasks: [], projects: [], cursor: 1, hasMore: false };
      case 'task.projects':
        return { projects: [] };
      case 'task.insights': {
        const request = input as Parameters<typeof emptyInsights>[0];
        const overdue = { ...task, title: `${request.today}에 밀린 일`, date: '2026-09-01' };
        return { ...emptyInsights(request), overdue: { count: 1, tasks: [overdue] } };
      }
      case 'task.update': {
        const { id, patch } = input as { id: string; patch: Partial<Task> };
        return { task: { ...task, id, ...patch, version: 2 } };
      }
      case 'task.create': {
        const before = saved.find(({ id }) => id === input.id);
        const created = before ?? ({ ...task, ...input } as Task);
        if (!before) saved.push(created);
        return { task: created };
      }
      default:
        throw new Error(`쓰지 않는 요청: ${procedure}`);
    }
  };
  return {
    state,
    asked: (procedure: string) => asked.filter((request) => request.procedure === procedure).map(({ input }) => input),
    fetchFromBff: async (address: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(address));
      const procedure = url.pathname.replace(`${TRPC_ENDPOINT}/`, '');
      const input = JSON.parse(String(init?.body ?? url.searchParams.get('input') ?? '{}'));
      asked.push({ procedure, input });
      if (!state.online || (state.failsInsights && procedure === 'task.insights')) throw new TypeError('Failed to fetch');
      const data = answer(procedure, input);
      if (state.losesAnswers) throw new TypeError('Failed to fetch');
      return Response.json({ result: { data } });
    },
  };
}

async function open(path: string, { hour = 23, minute = 0 } = {}) {
  vi.useFakeTimers({ now: new Date(2026, 8, 16, hour, minute) });
  const { state, asked, fetchFromBff } = createBff();
  vi.stubGlobal('fetch', vi.fn(fetchFromBff));
  vi.stubGlobal(
    'EventSource',
    class extends EventTarget {
      close() {}
    },
  );
  const router = getRouter();
  const { auth, taskCacheSession } = router.options.context;
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  render(<RouterProvider router={router} />, { container: document });

  const turn = async (visibilityState: DocumentVisibilityState) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibilityState);
    document.dispatchEvent(new Event('visibilitychange'));
    await step(100);
  };
  return {
    state,
    asked,
    go: (to: '/today' | '/projects') => void router.navigate({ to }),
    async leaveOpenFor(hours: number) {
      await turn('hidden');
      await step(hours * HOUR);
      await turn('visible');
    },
  };
}

const heroOf = (date: string) => screen.queryByText(t.today.hero.today({ date }));
const dayCell = (name: string) => screen.queryByRole('radio', { name });
const pickDay = async (name: string) => {
  fireEvent.click(await stepUntil(() => dayCell(name)));
  await step(100);
};
const pickedDays = () => screen.getAllByRole('radio', { checked: true }).map((cell) => cell.getAttribute('aria-label'));

describe('오늘 화면을 열어 둔 사이 날짜가 바뀌면 (T358)', () => {
  it('새 날을 받을 때까지 보던 화면을 두고, 받으면 새 날의 오늘과 새 범위의 업무가 보인다', async () => {
    const { state, asked, leaveOpenFor } = await open('/today');
    await stepUntil(() => heroOf(WED_16));

    state.online = false;
    await leaveOpenFor(9);
    await step(1_300);
    expect(heroOf(WED_16)).toBeTruthy();
    expect(dayCell('9월 21일 월요일')).toBeNull();

    state.online = true;
    await step(3_000);
    expect(heroOf(THU_17)).toBeTruthy();
    expect(pickedDays()).toEqual([THU_17]);
    await pickDay('9월 21일 월요일');
    expect(screen.queryByText(NEXT_MONDAY.title)).toBeTruthy();
    expect(asked('auth.getCurrentUser')).toHaveLength(1);
  });

  it.each([
    { name: '새 범위에 있는 고른 날은 남는다', picks: ['9월 18일 금요일'], shows: '9월 18일 금요일' },
    { name: '새 범위의 첫날을 골랐어도 남는다', picks: ['9월 15일 화요일'], shows: '9월 15일 화요일' },
    { name: '새 범위에서 빠진 날을 골랐으면 새 오늘을 보인다', picks: ['9월 14일 월요일'], shows: THU_17 },
    { name: '다른 날을 골랐다가 오늘을 다시 골랐으면 새 오늘을 보인다', picks: ['9월 18일 금요일', WED_16], shows: THU_17 },
  ])('$name', async ({ picks, shows }) => {
    const { leaveOpenFor } = await open('/today');
    for (const day of picks) await pickDay(day);
    expect(pickedDays()).toEqual(picks.slice(-1));

    await leaveOpenFor(9);
    expect(dayCell('9월 21일 월요일')).toBeTruthy();
    expect(pickedDays()).toEqual([shows]);
  });

  it('골라 둔 내일이 오늘이 되면, 그다음 날에는 새 오늘을 보인다', async () => {
    const { leaveOpenFor } = await open('/today');
    await pickDay(THU_17);
    await leaveOpenFor(9);
    expect(heroOf(THU_17)).toBeTruthy();
    await leaveOpenFor(24);
    expect(heroOf('9월 18일 금요일')).toBeTruthy();
    expect(pickedDays()).toEqual(['9월 18일 금요일']);
  });

  it('같은 날에 다시 보이면 묻지 않고, 고른 날도 그대로다', async () => {
    const { asked, leaveOpenFor } = await open('/today', { hour: 9 });
    await pickDay('9월 14일 월요일');
    const before = asked('task.snapshot').length;
    await leaveOpenFor(9);
    expect(asked('task.snapshot')).toHaveLength(before);
    expect(pickedDays()).toEqual(['9월 14일 월요일']);
  });

  it('다른 화면에 있는 사이 바뀌었으면, 돌아왔을 때 새 날의 오늘이 보인다', async () => {
    const { go } = await open('/today', { minute: 50 });
    await stepUntil(() => heroOf(WED_16));
    go('/projects');
    await stepUntil(() => screen.queryByText(t.projects.subtitle));
    await step(HOUR / 3);
    go('/today');
    await stepUntil(() => heroOf(THU_17));
    await step(HOUR);
    expect(heroOf(THU_17)).toBeTruthy();
  });
});

describe('인사이트를 열어 둔 사이 날짜가 바뀌면 (T358)', () => {
  it('새 날의 답을 받을 때까지 보던 내용을 두고, 받으면 고른 기간 그대로 새 날의 내용이 보인다', async () => {
    const { state, asked, leaveOpenFor } = await open('/insights');
    await stepUntil(() => screen.queryByText('2026-09-16에 밀린 일'));
    fireEvent.click(screen.getByRole('button', { name: '7일' }));
    await stepUntil(() => screen.queryByText('2026-09-16에 밀린 일'));

    state.online = false;
    await leaveOpenFor(9);
    await step(1_300);
    expect(screen.queryByText('2026-09-16에 밀린 일')).toBeTruthy();

    state.online = true;
    await step(3_000);
    expect(screen.queryByText('2026-09-17에 밀린 일')).toBeTruthy();
    expect(asked('task.insights').at(-1)).toEqual({ today: '2026-09-17', days: 7 });
    expect(asked('auth.getCurrentUser')).toHaveLength(1);
  });
});

describe('새 날의 인사이트를 받지 못한 채 누르면 (T358)', () => {
  it('밀린 일은 화면에 그려진 날이 아니라 누른 때의 오늘로 옮긴다', async () => {
    const { state, asked, leaveOpenFor } = await open('/insights');
    await stepUntil(() => screen.queryByText('2026-09-16에 밀린 일'));
    state.failsInsights = true;
    await leaveOpenFor(9);
    expect(screen.queryByText('2026-09-16에 밀린 일')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: t.insights.overdue.moveToTodayLabel({ title: '2026-09-16에 밀린 일' }) }));
    await step(100);
    expect(asked('task.update')).toMatchObject([{ patch: { date: '2026-09-17' } }]);
  });
});

describe('새 업무 화면을 열어 둔 사이 날짜가 바뀌면 (T358)', () => {
  const titleInput = () => screen.queryByPlaceholderText<HTMLInputElement>(t.taskNew.titlePlaceholder);
  const write = async (title: string) =>
    fireEvent.change(await stepUntil(titleInput), {
      target: { value: title },
    });
  const pressCreate = () => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${t.taskNew.create}`) }));

  it('쓰던 글은 남고, 만든 업무는 새 오늘에 들어간다', async () => {
    const { asked, leaveOpenFor } = await open('/tasks/new');
    await write('우유');
    await leaveOpenFor(9);
    expect(titleInput()?.value).toBe('우유');

    pressCreate();
    await stepUntil(() => heroOf(THU_17));
    expect(asked('task.create')).toMatchObject([{ title: '우유', date: '2026-09-17' }]);
    expect(screen.queryByText('우유')).toBeTruthy();
  });

  it('어제 만들고 답을 잃은 업무를 다시 만들어도 하나만 남고, 화면은 서버에 저장된 날을 따른다', async () => {
    const { state, asked, leaveOpenFor } = await open('/tasks/new');
    await write('우유');
    state.losesAnswers = true;
    pressCreate();
    await stepUntil(() => screen.queryByText(t.common.error.unexpected));

    await leaveOpenFor(9);
    state.losesAnswers = false;
    pressCreate();
    await stepUntil(() => heroOf(THU_17));
    expect(new Set(asked('task.create').map(({ id }) => id)).size).toBe(1);
    expect(asked('task.create').at(-1)).toMatchObject({ date: '2026-09-17' });
    expect(screen.queryByText('우유')).toBeNull();
    await pickDay(WED_16);
    expect(screen.queryAllByText('우유')).toHaveLength(1);
  });
});
