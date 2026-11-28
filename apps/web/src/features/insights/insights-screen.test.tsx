// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { Project, Task, TaskInsightsResponse } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { InsightsScreen } from '@/features/insights/insights-screen';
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
// 2026-09-16 12:00 로컬 — today는 클라이언트 로컬 날짜로 만든다.
const NOW = new Date(2026, 8, 16, 12).getTime();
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

function withOverdue(tasks: Task[]): TaskInsightsResponse {
  return { ...EMPTY_INSIGHTS, overdue: { count: tasks.length, tasks } };
}

const caches: TaskServerCache[] = [];
function setup(options: { insights?: TaskTransport['insights'] } = {}) {
  let rows: Task[] = [overdue];
  const transport: TaskTransport = {
    snapshot: vi.fn(async () => ({ tasks: [], projects: [project], cursor: 1 })),
    changes: vi.fn(async () => ({ tasks: [], projects: [], cursor: 1 })),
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
      options.insights ??
      vi.fn(async () => withOverdue(rows.filter((task) => task.status !== 'done' && task.date < '2026-09-16'))),
  };
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  caches.push(cache);
  const ui = (
    <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>
      <TaskServerCacheProvider cache={cache}>
        <InsightsScreenStoreProvider>
          <Suspense fallback={null}>
            <InsightsScreen now={NOW} />
          </Suspense>
        </InsightsScreenStoreProvider>
      </TaskServerCacheProvider>
    </I18nProvider>
  );
  return { transport, ui };
}

beforeEach(() => {
  mocks.props = undefined;
  mocks.navigate.mockReset();
});
afterEach(async () => {
  cleanup();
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
      .mockResolvedValue(EMPTY_INSIGHTS);
    const { ui } = setup({ insights });
    render(ui);
    await waitFor(() => expect(view()?.status).toBe('error'));
    expect(view().data).toBeUndefined();
    act(() => view().onRetry());
    await waitFor(() => expect(view().status).toBe('success'));
    expect(view().data).toEqual(EMPTY_INSIGHTS);
  });

  it('표본 부족(빈 데이터)도 success로 그대로 넘긴다 — 안내 분기는 View 몫이다', async () => {
    const { ui } = setup({ insights: async () => EMPTY_INSIGHTS });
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
});
