// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { TaskInsightsResponse } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  insufficientFixture,
  manyOverdueFixture,
  noIssuesFixture,
  sufficientFixture,
} from '@/features/insights/insights.fixtures';
import { InsightsView, type InsightsViewProps } from '@/features/insights/insights-view';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { ProgressBar } from '@/shared/ui';

function stubScroll({ reduceMotion }: { reduceMotion: boolean }) {
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' && reduceMotion }));
  return scrollIntoView;
}

function renderView(overrides: Partial<InsightsViewProps> = {}) {
  const props: InsightsViewProps = {
    status: 'success',
    data: sufficientFixture,
    period: 28,
    onPeriodChange: vi.fn(),
    onRetry: vi.fn(),
    onMoveToToday: vi.fn(),
    onComplete: vi.fn(),
    pendingTaskIds: new Set<string>(),
    onOpenTask: vi.fn(),
    onOpenProject: vi.fn(),
    ...overrides,
  };
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>
      <InsightsView {...props} />
    </I18nProvider>,
  );
  return props;
}

describe('InsightsView', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('진단 카드에 kind별 제목·권장 행동을 정수 퍼센트로 보여준다', () => {
    renderView();

    expect(screen.getByText('지난 일정 6개가 끝나지 않았어요')).toBeTruthy();
    expect(screen.getByText('아래 목록에서 오늘로 옮기거나 완료 처리하세요')).toBeTruthy();
    expect(screen.getByText('하루 8시간 넘게 잡은 날은 완료율이 31%로 떨어져요')).toBeTruthy();
    expect(screen.getByText('저녁 일정 완료율이 18%예요')).toBeTruthy();
    expect(screen.getByText('중요한 일은 완료율이 가장 높은 시간대(오전)로 옮겨보세요')).toBeTruthy();
    expect(screen.getByText("'영어 공부' 진행이 멈춰 있어요(32%)")).toBeTruthy();
    expect(screen.getByText('지난 기간보다 완료율이 12%p 떨어졌어요')).toBeTruthy();
  });

  it('요약 카드에 완료율과 직전 기간 대비를 보여준다', () => {
    renderView();

    expect(screen.getByText('직전 기간보다 ▼ 12%p')).toBeTruthy();
    const { plannedCount, doneCount } = sufficientFixture.summary;
    expect(screen.getByText(new RegExp(`계획 ${plannedCount}개 · 완료 ${doneCount}개 · 완료 시간 `))).toBeTruthy();
  });

  it('기간 칩은 현재 기간을 pressed로 표시하고 누르면 콜백을 부른다', () => {
    const props = renderView();

    expect(screen.getByRole('button', { name: '28일' }).getAttribute('aria-pressed')).toBe('true');
    const seven = screen.getByRole('button', { name: '7일' });
    expect(seven.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(seven);
    expect(props.onPeriodChange).toHaveBeenCalledWith(7);
  });

  it('밀린 일 행 탭·오늘로·완료가 각 콜백에 태스크 id를 넘긴다', () => {
    const props = renderView();
    const first = sufficientFixture.overdue.tasks[0];
    if (!first) throw new Error('픽스처에 밀린 일이 없다');

    fireEvent.click(screen.getByText(first.title));
    expect(props.onOpenTask).toHaveBeenCalledWith(first.id);

    fireEvent.click(screen.getByRole('button', { name: `${first.title} 오늘로 옮기기` }));
    expect(props.onMoveToToday).toHaveBeenCalledWith(first.id);

    const firstRow = screen.getByText(first.title).closest('li');
    if (!firstRow) throw new Error('밀린 일 행을 찾지 못했다');
    fireEvent.click(within(firstRow).getByRole('button', { name: '완료로 표시' }));
    expect(props.onComplete).toHaveBeenCalledWith(first.id);
  });

  it('pendingTaskIds 행의 오늘로·완료 버튼은 비활성이다', () => {
    const first = sufficientFixture.overdue.tasks[0];
    if (!first) throw new Error('픽스처에 밀린 일이 없다');
    const props = renderView({ pendingTaskIds: new Set([first.id]) });

    const firstRow = screen.getByText(first.title).closest('li');
    if (!firstRow) throw new Error('밀린 일 행을 찾지 못했다');
    const move = within(firstRow).getByRole<HTMLButtonElement>('button', { name: `${first.title} 오늘로 옮기기` });
    const complete = within(firstRow).getByRole<HTMLButtonElement>('button', { name: '완료로 표시' });
    expect(move.disabled).toBe(true);
    expect(complete.disabled).toBe(true);
    expect(complete.getAttribute('data-pending')).toBe('true');
    fireEvent.click(move);
    expect(props.onMoveToToday).not.toHaveBeenCalled();

    const other = sufficientFixture.overdue.tasks[1];
    if (!other) throw new Error('픽스처에 밀린 일이 둘 미만이다');
    const otherRow = screen.getByText(other.title).closest('li');
    if (!otherRow) throw new Error('다른 밀린 일 행을 찾지 못했다');
    const otherComplete = within(otherRow).getByRole<HTMLButtonElement>('button', { name: '완료로 표시' });
    expect(otherComplete.disabled).toBe(false);
    expect(otherComplete.getAttribute('data-pending')).toBeNull();
  });

  it('overdue 진단 카드를 누르면 밀린 일 섹션으로 스크롤하고, stalledProject 카드는 프로젝트를 연다', () => {
    const scrollIntoView = stubScroll({ reduceMotion: false });
    const props = renderView();

    fireEvent.click(screen.getByRole('button', { name: /지난 일정 6개가 끝나지 않았어요/ }));
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    const section = screen.getByRole('region', { name: '밀린 일' });
    expect(scrollIntoView.mock.contexts[0]).toBe(section);

    fireEvent.click(screen.getByRole('button', { name: /진행이 멈춰 있어요/ }));
    expect(props.onOpenProject).toHaveBeenCalledWith('p-study');
    // 나머지 진단은 이동하지 않는 카드다
    expect(screen.queryByRole('button', { name: /저녁 일정 완료율/ })).toBeNull();
  });

  it.each([
    { reduceMotion: false, behavior: 'smooth' },
    { reduceMotion: true, behavior: 'auto' },
  ])('밀린 일로 갈 때 모션 줄이기 설정을 따르고(줄이기: $reduceMotion), 포커스도 옮긴다', ({ reduceMotion, behavior }) => {
    const scrollIntoView = stubScroll({ reduceMotion });
    renderView();
    fireEvent.click(screen.getByRole('button', { name: /지난 일정 6개가 끝나지 않았어요/ }));
    expect(scrollIntoView.mock.calls).toEqual([[{ behavior, block: 'start' }]]);
    expect(document.activeElement).toBe(screen.getByRole('region', { name: '밀린 일' }));
  });

  it('밀린 일이 21개 이상이면 20개만 보여주고 외 N개를 알린다', () => {
    renderView({ data: manyOverdueFixture });

    const section = screen.getByRole('region', { name: '밀린 일' });
    expect(within(section).getAllByRole('listitem')).toHaveLength(20);
    expect(within(section).getByText('외 1개')).toBeTruthy();
    expect(within(section).getByText('21개')).toBeTruthy();
  });

  it('차트 막대에 숫자를 담은 aria-label이 있다', () => {
    renderView();

    expect(screen.getByRole('img', { name: /^저녁 완료율 18%/ })).toBeTruthy();
    expect(screen.getByRole('img', { name: /^금요일 완료율 31%|^금 완료율 31%/ })).toBeTruthy();
    expect(screen.getAllByRole('img', { name: /계획 \d+개 중 \d+개 완료/ })).toHaveLength(28);
    expect(screen.getByRole('img', { name: '새벽 일정 없음' })).toBeTruthy();
  });

  it('진단이 짚은 시간대와 요일의 막대만 강조색이다', () => {
    const { container } = render(<ProgressBar value={1} tone="danger" />);
    const emphasis = container.firstElementChild?.firstElementChild?.className;
    renderView({
      data: {
        ...sufficientFixture,
        insights: [
          {
            kind: 'weakTime',
            severity: 'warning',
            params: { bucket: 'evening', rate: 0.18, overallRate: 0.62, bestBucket: 'morning' },
          },
          { kind: 'weakWeekday', severity: 'warning', params: { weekday: 4, rate: 0.31, overallRate: 0.62 } },
        ],
      },
    });

    const emphasized = screen
      .getAllByRole('img')
      .filter((row) => [...row.querySelectorAll('div')].some((bar) => bar.className === emphasis));
    expect(emphasized.map((row) => row.firstElementChild?.textContent)).toEqual(['저녁', '금']);
  });

  it('7일 창이면 일별 막대가 7개다', () => {
    renderView({ data: { ...sufficientFixture, daily: sufficientFixture.daily.slice(-7) }, period: 7 });

    expect(screen.getAllByRole('img', { name: /계획 \d+개 중 \d+개 완료/ })).toHaveLength(7);
  });

  it('표본 부족이면 요약·차트 대신 안내를 보여주되 밀린 일은 그대로 보여준다', () => {
    renderView({ data: insufficientFixture });

    expect(screen.getByText('일정이 10개 이상 쌓이면 패턴을 분석해 드려요')).toBeTruthy();
    expect(screen.getByText('최근 28일 동안 일정이 4개예요')).toBeTruthy();
    expect(screen.queryByText('근거')).toBeNull();
    expect(screen.queryByText('완료율')).toBeNull();
    expect(screen.getByRole('region', { name: '밀린 일' })).toBeTruthy();
    expect(screen.getByText('지난 일정 2개가 끝나지 않았어요')).toBeTruthy();
  });

  it('진단이 없으면 긍정 상태를 보여주고 밀린 일 빈 상태를 보여준다', () => {
    renderView({ data: noIssuesFixture });

    expect(screen.getByText('특별한 문제 패턴이 없어요')).toBeTruthy();
    expect(screen.getByText('밀린 일이 없어요')).toBeTruthy();
    expect(screen.getByText('근거')).toBeTruthy();
  });

  it('로딩 중에는 스피너를, 에러에서는 다시 시도 버튼을 보여준다', () => {
    const pending = renderView({ status: 'pending', data: undefined });
    expect(screen.getByRole('status', { name: '로딩 중' })).toBeTruthy();
    expect(screen.queryByText('진단')).toBeNull();
    cleanup();

    renderView({ status: 'error', data: undefined, onRetry: pending.onRetry });
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(pending.onRetry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('daily·요일·시간대·프로젝트가 빈 배열이어도 화면이 깨지지 않는다', () => {
    const emptySeries: TaskInsightsResponse = {
      ...noIssuesFixture,
      daily: [],
      byWeekday: [],
      byTimeBucket: [],
      byProject: [],
    };
    renderView({ data: emptySeries });

    expect(screen.getByText('특별한 문제 패턴이 없어요')).toBeTruthy();
    expect(screen.getByText('근거')).toBeTruthy();
    expect(screen.getByText('일별 완료')).toBeTruthy();
    expect(screen.getByText('시간대별 완료율')).toBeTruthy();
    expect(screen.getByText('요일별 완료율')).toBeTruthy();
    expect(screen.queryByText('프로젝트별 완료율')).toBeNull();
    expect(screen.getByText('밀린 일이 없어요')).toBeTruthy();
  });

  it('밀린 일 프로젝트 점은 null이면 회색, 찾으면 그 색, 창에 없으면 그리지 않는다. 찾은 프로젝트에 이름이 없으면 이름 없는 점이다', () => {
    const named = sufficientFixture.overdue.tasks.find((task) => task.projectId === 'p-work');
    const unassigned = sufficientFixture.overdue.tasks.find((task) => task.projectId === null);
    if (!named || !unassigned) throw new Error('픽스처에 프로젝트 있는/없는 밀린 일이 없다');
    const orphan = { ...named, id: 'overdue-orphan', title: '창 밖의 프로젝트 일정', projectId: 'p-missing' };
    const nameless = { ...named, id: 'overdue-nameless', title: '이름을 모르는 프로젝트 일정', projectId: 'p-nameless' };
    const counts = { plannedCount: 1, doneCount: 0, completionRate: 0 };
    renderView({
      data: {
        ...sufficientFixture,
        byProject: [...sufficientFixture.byProject, { projectId: 'p-nameless', name: null, color: null, ...counts }],
        overdue: { count: 4, tasks: [named, unassigned, orphan, nameless] },
      },
    });

    const section = screen.getByRole('region', { name: '밀린 일' });
    const foundRow = within(section).getByText(named.title).closest('li');
    const noneRow = within(section).getByText(unassigned.title).closest('li');
    const missingRow = within(section).getByText(orphan.title).closest('li');
    const namelessRow = within(section).getByText(nameless.title).closest('li');
    if (!foundRow || !noneRow || !missingRow || !namelessRow) throw new Error('밀린 일 행을 찾지 못했다');

    const foundDot = within(foundRow).getByLabelText('업무');
    const noneDot = within(noneRow).getByLabelText('프로젝트 없음');
    const namelessDot = namelessRow.querySelector('span[aria-hidden]');
    expect(foundDot.className).not.toBe(noneDot.className);
    expect(namelessDot?.className).toBe(noneDot.className);
    expect(within(namelessRow).queryByLabelText('프로젝트 없음')).toBeNull();
    expect(within(missingRow).queryByLabelText('프로젝트 없음')).toBeNull();
    expect(within(missingRow).queryByLabelText('업무')).toBeNull();
    expect(missingRow.querySelector('span[aria-hidden]')).toBeNull();
    // 점을 그리지 않으면 프로젝트 이름도 없다
    expect(within(missingRow).queryByText('업무')).toBeNull();
  });

  it('완료 버튼은 이름을 완료로 표시로 두고 aria-describedby로 자기 행의 제목을 가리킨다', () => {
    renderView();

    const section = screen.getByRole('region', { name: '밀린 일' });
    const buttons = within(section).getAllByRole('button', { name: '완료로 표시' });
    expect(buttons).toHaveLength(sufficientFixture.overdue.tasks.length);
    const ids = buttons.map((button, index) => {
      const task = sufficientFixture.overdue.tasks[index];
      if (!task) throw new Error('픽스처에 밀린 일이 없다');
      const describedBy = button.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      expect(document.getElementById(describedBy ?? '')?.textContent).toBe(task.title);
      return describedBy;
    });
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('완료 버튼은 평소 빈 원이고 처리 중일 때만 체크가 보이며 aria-label은 완료로 표시다', () => {
    const first = sufficientFixture.overdue.tasks[0];
    if (!first) throw new Error('픽스처에 밀린 일이 없다');
    renderView({ pendingTaskIds: new Set([first.id]) });

    const section = screen.getByRole('region', { name: '밀린 일' });
    const buttons = within(section).getAllByRole('button', { name: '완료로 표시' });
    expect(buttons.length).toBeGreaterThan(1);
    const pending = buttons[0];
    const idle = buttons[1];
    if (!pending || !idle) throw new Error('완료 버튼을 찾지 못했다');
    expect(pending.getAttribute('data-pending')).toBe('true');
    expect(idle.getAttribute('data-pending')).toBeNull();
    expect(pending.querySelector('svg')).toBeTruthy();
    expect(idle.querySelector('svg')).toBeTruthy();
  });
});
