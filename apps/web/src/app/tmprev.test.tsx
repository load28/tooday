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
  const state = { online: true, losesAnswers: false, noInsights: false, expired: false, slow: 0 };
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
      case 'auth.refresh':
        return {};
      case 'task.update':
        return { task: { ...task, ...(input.patch as object), version: 2 } };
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
    all: asked,
    state,
    asked: (procedure: string) => asked.filter((request) => request.procedure === procedure).map(({ input }) => input),
    fetchFromBff: async (address: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(address));
      const procedure = url.pathname.replace(`${TRPC_ENDPOINT}/`, '');
      const input = JSON.parse(String(init?.body ?? url.searchParams.get('input') ?? '{}'));
      asked.push({ procedure, input });
      if (!state.online) throw new TypeError('Failed to fetch');
      if (state.expired) return Response.json({ error: { message: 'x', code: -32001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } } }, { status: 401 });
      if (procedure === 'task.insights' && state.noInsights) throw new TypeError('Failed to fetch');
      if (state.slow) await new Promise((r) => setTimeout(r, state.slow));
      const data = answer(procedure, input);
      if (state.losesAnswers) throw new TypeError('Failed to fetch');
      return Response.json({ result: { data } });
    },
  };
}

async function open(path: string, { hour = 23, minute = 0 } = {}) {
  vi.useFakeTimers({ now: new Date(2026, 8, 16, hour, minute) });
  const { state, asked, all, fetchFromBff } = createBff();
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
    all,
    router,
    turn,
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


const log = (name: string, value: unknown) => console.log(`@@${name} ${JSON.stringify(value)}`);
describe('probe', () => {
  it('A 자정 직후 오늘로', async () => {
    const { asked } = await open('/insights', { minute: 59 });
    const b = await stepUntil(() => screen.queryByRole('button', { name: /오늘로 옮기기/ }));
    await step(61_000 - 1_000);
    log('A now', [new Date().toString(), !!screen.queryByText('2026-09-16에 밀린 일')]);
    fireEvent.click(b);
    await step(200);
    log('A update', asked('task.update'));
  });
  it('B 인사이트만 실패하는 동안 오늘로', async () => {
    const { asked, state, leaveOpenFor } = await open('/insights');
    await stepUntil(() => screen.queryByRole('button', { name: /오늘로 옮기기/ }));
    state.noInsights = true;
    await leaveOpenFor(9);
    fireEvent.click(screen.getByRole('button', { name: /오늘로 옮기기/ }));
    await step(200);
    log('B update', [new Date().toString(), asked('task.update')]);
  });
  it('C 떠나면 멈춘다', async () => {
    const { asked, state, leaveOpenFor, go } = await open('/insights');
    await stepUntil(() => screen.queryByText('2026-09-16에 밀린 일'));
    state.noInsights = true;
    await leaveOpenFor(9);
    await step(60_000);
    const before = asked('task.insights').length;
    go('/projects');
    await stepUntil(() => screen.queryByText(t.projects.subtitle));
    const left = asked('task.insights').length;
    await step(10 * 60_000);
    log('C', { before, left, after: asked('task.insights').length });
  });
  it('D 바뀌는 순간 비지 않고 요소가 남는다', async () => {
    const { leaveOpenFor, state } = await open('/today');
    await stepUntil(() => heroOf(WED_16));
    const button = screen.getAllByRole('radio')[0]!;
    const group = button.parentElement!;
    const seen: string[] = [];
    const look = () => {
      const text = heroOf(WED_16) ? 'WED' : heroOf(THU_17) ? 'THU' : 'NONE';
      const hidden = [...document.querySelectorAll<HTMLElement>('*')].filter((e) => e.style?.display === 'none').length;
      const now = `${text}:${hidden}:${group.isConnected}`;
      if (seen.at(-1) !== now) seen.push(now);
    };
    look();
    new MutationObserver(look).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    state.slow = 700;
    await leaveOpenFor(9);
    for (let i = 0; i < 300; i += 1) { await step(10); look(); }
    log('D', seen);
  });
  it('E 받는 중 기간을 바꾸면', async () => {
    const { leaveOpenFor, state } = await open('/insights');
    await stepUntil(() => screen.queryByText('2026-09-16에 밀린 일'));
    state.slow = 1000;
    await leaveOpenFor(9);
    fireEvent.click(screen.getByRole('button', { name: '7일' }));
    const seen: string[] = [];
    for (let i = 0; i < 400; i += 1) {
      await step(10);
      const now = screen.queryByText('2026-09-16에 밀린 일') ? '16' : screen.queryByText('2026-09-17에 밀린 일') ? '17' : 'spinner';
      if (!seen.at(-1)?.startsWith(now)) seen.push(`${now}@${i * 10}`);
    }
    log('E', seen);
  });
  it('F 세션이 끝난 채 다시 보이면', async () => {
    for (const random of [0.5, 0.001]) {
      vi.spyOn(Math, 'random').mockReturnValue(random);
      const { leaveOpenFor, state, all, router } = await open('/today');
      await stepUntil(() => heroOf(WED_16));
      state.expired = true;
      state.slow = 0;
      const from = all.length;
      await leaveOpenFor(9);
      await step(60_000);
      const at = all.length;
      await step(600_000);
      log('F', { random, path: router.state.location.pathname, asked: all.slice(from).map((a) => a.procedure), later: all.length - at });
      cleanup();
      for (const clean of cleanups.splice(0)) await clean();
    }
  });
  it('G 브라우저가 연결 없음을 알 때', async () => {
    const { turn, asked } = await open('/insights');
    await stepUntil(() => screen.queryByText('2026-09-16에 밀린 일'));
    await turn('hidden');
    await step(9 * HOUR);
    window.dispatchEvent(new Event('offline'));
    await turn('visible');
    await step(40 * 60_000);
    const kept = !!screen.queryByText('2026-09-16에 밀린 일');
    window.dispatchEvent(new Event('online'));
    await step(100);
    log('G', { kept, moved: !!screen.queryByText('2026-09-17에 밀린 일'), asked: asked('task.insights') });
  });
  it('H 시간대를 옮겼다 돌아온 뒤 다시 바뀌면', async () => {
    const { leaveOpenFor } = await open('/today', { hour: 1 });
    await stepUntil(() => heroOf(WED_16));
    vi.setSystemTime(new Date(2026, 8, 15, 20));
    await leaveOpenFor(0);
    const back = !!heroOf('9월 15일 화요일');
    vi.setSystemTime(new Date(2026, 8, 16, 2));
    await leaveOpenFor(0);
    log('H', { back, forward: !!heroOf(WED_16) });
  });
});
