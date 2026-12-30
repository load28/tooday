// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { Project, Task, TaskInsightsResponse } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { emptyInsights } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { ACTION_ERROR_NOTICE_MS, InsightsScreen } from '@/features/insights/insights-screen';
import { InsightsScreenStoreProvider } from '@/features/insights/insights-screen-store';
import type { InsightsViewProps } from '@/features/insights/insights-view';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const mocks = vi.hoisted(() => ({ props: undefined as unknown, navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }));
// InsightsView는 C 단위의 순수 표현 컴포넌트다. 컨테이너가 넘기는 props만 가로채 검증한다.
vi.mock('@/features/insights/insights-view', () => ({
  InsightsView: (props: InsightsViewProps) => {
    mocks.props = props;
    return null;
  },
}));

const view = () => mocks.props as InsightsViewProps;
const project: Project = { id: 'p1', name: '앱', color: 'blue' };
const overdue: Task = {
  id: 'old',
  projectId: 'p1',
  title: '밀린 일',
  date: '2026-09-01',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 1,
};

const TODAY = '2026-09-16';
const emptyForScreen = (days: 7 | 28 = 28) => emptyInsights({ today: TODAY, days });

function withOverdue(tasks: Task[], days: 7 | 28 = 28): TaskInsightsResponse {
  return { ...emptyForScreen(days), overdue: { count: tasks.length, tasks } };
}

const caches: TaskServerCache[] = [];
function setup(options: { insights?: TaskTransport['insights']; overdue?: Task[] } = {}) {
  let rows: Task[] = options.overdue ?? [overdue];
  const transport: TaskTransport = {
    snapshot: vi.fn(async () => ({ tasks: [], projects: [project], cursor: 1 })),
    changes: vi.fn(async () => ({ tasks: [], projects: [], cursor: 1, hasMore: false })),
    update: vi.fn(async ({ id, patch }) => {
      const row = rows.find((task) => task.id === id);
      if (!row) throw new Error('not found');
      const updated = { ...row, ...patch, version: row.version + 1 };
      rows = rows.map((task) => (task.id === id ? updated : task));
      return { task: updated };
    }),
    create: vi.fn(),
    remove: vi.fn(),
    createProject: vi.fn(),
    subscribe: vi.fn(() => () => {}),
    summaries: vi.fn(async () => ({ projects: [] })),
    // 서버처럼 오늘 이전의 미완료만 밀린 일로 돌려준다
    insights:
      options.insights ?? vi.fn(async () => withOverdue(rows.filter((task) => task.status !== 'done' && task.date < TODAY))),
  };
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  caches.push(cache);
  const ui = (
    <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>
      <TaskServerCacheProvider cache={cache}>
        <InsightsScreenStoreProvider>
          <Suspense fallback={null}>
            <InsightsScreen today={TODAY} />
          </Suspense>
        </InsightsScreenStoreProvider>
      </TaskServerCacheProvider>
    </I18nProvider>
  );
  return { transport, ui };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 8, 16, 12) });
  mocks.props = undefined;
  mocks.navigate.mockReset();
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

describe('인사이트 컨테이너', () => {
  it('로컬 오늘과 기본 기간 28일로 조회하고 로딩 → 성공 상태를 View에 넘긴다', async () => {
    const { transport, ui } = setup();
    render(ui);
    await waitFor(() => expect(view()?.status).toBe('pending'));
    expect(view().data).toBeUndefined();
    expect(view().period).toBe(28);
    await waitFor(() => expect(view().status).toBe('success'));
    expect(transport.insights).toHaveBeenCalledWith({ today: '2026-09-16', days: 28 }, expect.any(AbortSignal));
    expect(view().data?.overdue.tasks).toEqual([overdue]);
    expect(view().pendingTaskIds.size).toBe(0);
  });

  it('기간을 바꾸면 그 기간으로 다시 조회한다', async () => {
    const { transport, ui } = setup();
    render(ui);
    await waitFor(() => expect(view()?.status).toBe('success'));
    act(() => view().onPeriodChange(7));
    await waitFor(() => expect(view().period).toBe(7));
    await waitFor(() =>
      expect(transport.insights).toHaveBeenCalledWith({ today: '2026-09-16', days: 7 }, expect.any(AbortSignal)),
    );
  });

  it('조회 실패는 error 상태로 넘기고 onRetry로 다시 불러온다', async () => {
    const insights = vi
      .fn<TaskTransport['insights']>()
      .mockRejectedValueOnce(new Error('네트워크'))
      .mockResolvedValue(emptyForScreen());
    const { ui } = setup({ insights });
    render(ui);
    await waitFor(() => expect(view()?.status).toBe('error'));
    expect(view().data).toBeUndefined();
    act(() => view().onRetry());
    await waitFor(() => expect(view().status).toBe('success'));
    expect(view().data).toEqual(emptyForScreen());
  });

  it('표본 부족(빈 데이터)도 success로 그대로 넘긴다 — 안내 분기는 View 몫이다', async () => {
    const { ui } = setup({ insights: async () => emptyForScreen() });
    render(ui);
    await waitFor(() => expect(view()?.status).toBe('success'));
    expect(view().data?.insufficient).toBe(true);
  });

  it("'오늘로'는 날짜만 오늘로 바꾸고 집계를 다시 불러와 목록에서 사라진다", async () => {
    const { transport, ui } = setup();
    render(ui);
    await waitFor(() => expect(view()?.data?.overdue.count).toBe(1));
    act(() => view().onMoveToToday('old'));
    await waitFor(() => expect(view().pendingTaskIds.has('old')).toBe(true));
    await waitFor(() => expect(view().data?.overdue.count).toBe(0));
    expect(transport.update).toHaveBeenCalledWith({ id: 'old', patch: { date: '2026-09-16' } }, expect.any(AbortSignal));
    await waitFor(() => expect(view().pendingTaskIds.size).toBe(0));
  });

  it('완료는 status만 done으로 바꾸고 집계를 다시 불러온다', async () => {
    const { transport, ui } = setup();
    render(ui);
    await waitFor(() => expect(view()?.data?.overdue.count).toBe(1));
    act(() => view().onComplete('old'));
    await waitFor(() => expect(view().data?.overdue.count).toBe(0));
    expect(transport.update).toHaveBeenCalledWith({ id: 'old', patch: { status: 'done' } }, expect.any(AbortSignal));
  });

  it('행 탭과 프로젝트 카드 탭은 라우터 이동으로 연결한다', async () => {
    const { ui } = setup();
    render(ui);
    await waitFor(() => expect(view()?.status).toBe('success'));
    act(() => view().onOpenTask('old'));
    expect(mocks.navigate).toHaveBeenLastCalledWith({ to: '/tasks/$taskId', params: { taskId: 'old' } });
    act(() => view().onOpenProject('p1'));
    expect(mocks.navigate).toHaveBeenLastCalledWith({ to: '/projects/$projectId', params: { projectId: 'p1' } });
  });

  it('액션이 실패하면 오류를 알리고 행을 다시 누를 수 있게 둔다', async () => {
    const { transport, ui } = setup();
    transport.update = vi.fn(async () => {
      throw new Error('저장 실패');
    });
    const screen = render(ui);
    await waitFor(() => expect(view()?.data?.overdue.count).toBe(1));
    act(() => view().onMoveToToday('old'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
    await waitFor(() => expect(view().pendingTaskIds.size).toBe(0));
    expect(view().data?.overdue.count).toBe(1);
  });

  it('새 액션이 시작되면 이전 실패 알림을 바로 지운다', async () => {
    const other: Task = { ...overdue, id: 'other', title: '다른 일' };
    const { transport, ui } = setup({ overdue: [overdue, other] });
    transport.update = vi.fn(async ({ id, patch }) => {
      if (id === 'old') throw new Error('저장 실패');
      const row = other;
      const updated = { ...row, ...patch, version: row.version + 1 };
      return { task: updated };
    });
    const screen = render(ui);
    await waitFor(() => expect(view()?.data?.overdue.count).toBe(2));
    act(() => view().onMoveToToday('old'));
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
    act(() => view().onComplete('other'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('함께 누른 다른 행이 나중에 성공해도 실패 알림이 남고, 끝난 행만 다시 누를 수 있다 (T378)', async () => {
    const other: Task = { ...overdue, id: 'other', title: '다른 일' };
    const { transport, ui } = setup({ overdue: [overdue, other] });
    const save = transport.update;
    const answers = { old: Promise.withResolvers<void>(), other: Promise.withResolvers<void>() };
    transport.update = async (input, signal) => {
      await answers[input.id as keyof typeof answers].promise;
      return save(input, signal);
    };
    const screen = render(ui);
    await waitFor(() => expect(view()?.data?.overdue.count).toBe(2));
    act(() => view().onComplete('old'));
    act(() => view().onComplete('other'));
    expect(view().pendingTaskIds).toEqual(new Set(['old', 'other']));
    answers.old.reject(new Error('저장 실패'));
    await waitFor(() => expect(view().pendingTaskIds).toEqual(new Set(['other'])));
    expect(screen.queryByRole('alert')).not.toBeNull();
    answers.other.resolve();
    await waitFor(() => expect(view().data?.overdue.count).toBe(1));
    expect(view().pendingTaskIds.size).toBe(0);
    expect(screen.queryByRole('alert')).not.toBeNull();
  });

  it('실패 알림은 몇 초 뒤 자동으로 사라진다', async () => {
    const { transport, ui } = setup();
    transport.update = vi.fn(async () => {
      throw new Error('저장 실패');
    });
    const screen = render(ui);
    await waitFor(() => expect(view()?.data?.overdue.count).toBe(1));
    // 조회에 쓰는 타이머는 그대로 두고, 실패 알림 타이머만 가로채 즉시 실행한다.
    const queued = new Map<number, () => void>();
    let nextId = 0;
    const realSetTimeout = globalThis.setTimeout.bind(globalThis);
    const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === ACTION_ERROR_NOTICE_MS && typeof fn === 'function') {
        const id = ++nextId;
        queued.set(id, () => {
          queued.delete(id);
          (fn as (...rest: unknown[]) => void)(...args);
        });
        return id as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn as never, delay as never, ...args);
    }) as unknown as typeof setTimeout);
    vi.spyOn(globalThis, 'clearTimeout').mockImplementation((id) => {
      if (typeof id === 'number' && queued.has(id)) {
        queued.delete(id);
        return;
      }
      realClearTimeout(id);
    });
    try {
      act(() => view().onMoveToToday('old'));
      await waitFor(() => expect(screen.getByRole('alert')).toBeDefined());
      await waitFor(() => expect(queued.size).toBe(1));
      act(() => {
        for (const run of [...queued.values()]) run();
      });
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      vi.restoreAllMocks();
    }
  });
});
