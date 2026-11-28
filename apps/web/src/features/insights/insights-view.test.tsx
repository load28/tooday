// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  insufficientFixture,
  manyOverdueFixture,
  noIssuesFixture,
  sufficientFixture,
} from '@/features/insights/insights.fixtures';
import { InsightsView, type InsightsViewProps } from '@/features/insights/insights-view';
import { getDictionary, I18nProvider } from '@/shared/i18n';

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
  afterEach(cleanup);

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

    fireEvent.click(screen.getByRole('button', { name: `${first.title} 완료 처리` }));
    expect(props.onComplete).toHaveBeenCalledWith(first.id);
  });

  it('pendingTaskIds 행의 오늘로·완료 버튼은 비활성이다', () => {
    const first = sufficientFixture.overdue.tasks[0];
    if (!first) throw new Error('픽스처에 밀린 일이 없다');
    const props = renderView({ pendingTaskIds: new Set([first.id]) });

    const move = screen.getByRole<HTMLButtonElement>('button', { name: `${first.title} 오늘로 옮기기` });
    const complete = screen.getByRole<HTMLButtonElement>('button', { name: `${first.title} 완료 처리` });
    expect(move.disabled).toBe(true);
    expect(complete.disabled).toBe(true);
    fireEvent.click(move);
    expect(props.onMoveToToday).not.toHaveBeenCalled();

    const other = sufficientFixture.overdue.tasks[1];
    if (!other) throw new Error('픽스처에 밀린 일이 둘 미만이다');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: `${other.title} 완료 처리` }).disabled).toBe(false);
  });

  it('overdue 진단 카드를 누르면 밀린 일 섹션으로 스크롤하고, stalledProject 카드는 프로젝트를 연다', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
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
});
