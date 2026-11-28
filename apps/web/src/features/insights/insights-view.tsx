import * as stylex from '@stylexjs/stylex';
import type { InsightPeriod, TaskInsightsResponse } from '@tooday/shared';
import { ChartColumn } from 'lucide-react';
import { useCallback, useRef } from 'react';
import { DiagnosisList } from '@/features/insights/diagnosis-list';
import { EvidenceCharts } from '@/features/insights/evidence-charts';
import { styles } from '@/features/insights/insights-view.styles';
import { OverdueSection } from '@/features/insights/overdue-section';
import { PeriodSegment } from '@/features/insights/period-segment';
import { SummaryCard } from '@/features/insights/summary-card';
import { useT } from '@/shared/i18n';
import { AppBar, Button, Screen, Spinner, Surface, Text } from '@/shared/ui';

/**
 * 인사이트 화면의 순수 표현 컴포넌트 계약 (스펙 7절 고정).
 * 데이터 fetch·업무 액션·라우터는 컨테이너(`insights-screen.tsx`)가 소유하고 콜백으로 내려준다.
 */
export interface InsightsViewProps {
  status: 'pending' | 'error' | 'success';
  /** success일 때 존재 */
  data: TaskInsightsResponse | undefined;
  period: InsightPeriod;
  onPeriodChange(period: InsightPeriod): void;
  onRetry(): void;
  /** 밀린 일 '오늘로' */
  onMoveToToday(taskId: string): void;
  /** 밀린 일 완료 */
  onComplete(taskId: string): void;
  /** 액션 진행 중 행 — 버튼 비활성 */
  pendingTaskIds: ReadonlySet<string>;
  /** 행 탭 → /tasks/$taskId */
  onOpenTask(taskId: string): void;
  /** stalledProject 카드 탭 */
  onOpenProject(projectId: string): void;
}

/**
 * 인사이트 화면 — 요약 → 진단(원인·권장 행동) → 밀린 일(바로 고치기) → 근거 차트.
 * 뷰포트·하단 탭바는 `routes/_app/_tabs` 레이아웃이 소유한다 — 여기선 헤더·본문만 그린다.
 */
export function InsightsView(props: InsightsViewProps) {
  const { status, data, period, onPeriodChange, onRetry } = props;
  const t = useT();

  return (
    <>
      <Screen.Header>
        <AppBar>
          <AppBar.Title>{t.insights.title}</AppBar.Title>
          <AppBar.Trailing>
            <PeriodSegment period={period} onPeriodChange={onPeriodChange} />
          </AppBar.Trailing>
        </AppBar>
      </Screen.Header>
      <Screen.Content>
        {status === 'pending' ? <PendingState /> : null}
        {status === 'error' ? <ErrorState onRetry={onRetry} /> : null}
        {status === 'success' && data ? <InsightsBody {...props} data={data} /> : null}
      </Screen.Content>
    </>
  );
}

function PendingState() {
  return (
    <div {...stylex.props(styles.stateBox)}>
      <div {...stylex.props(styles.spinnerSize)}>
        <Spinner />
      </div>
    </div>
  );
}

function ErrorState({ onRetry }: { onRetry(): void }) {
  const t = useT();
  return (
    <div {...stylex.props(styles.page)}>
      <Surface tone="dangerSoft" radius="2xl" padding="lg" role="alert">
        <div {...stylex.props(styles.stateBox, styles.errorBox)}>
          <Text variant="bodyLgStrong" tone="danger" align="center">
            {t.insights.error.title}
          </Text>
          <Button tone="brand" size="lg" onClick={onRetry}>
            {t.insights.error.retry}
          </Button>
        </div>
      </Surface>
    </div>
  );
}

function InsightsBody({
  data,
  onMoveToToday,
  onComplete,
  pendingTaskIds,
  onOpenTask,
  onOpenProject,
}: InsightsViewProps & { data: TaskInsightsResponse }) {
  const overdueRef = useRef<HTMLElement>(null);

  // overdue 진단 카드 → 같은 화면의 '밀린 일'로. 모션 줄이기 설정이면 즉시 이동하고, 키보드·스크린리더 포커스도 옮긴다.
  const goToOverdue = useCallback(() => {
    const section = overdueRef.current;
    if (!section) return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    section.scrollIntoView?.({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    section.focus({ preventScroll: true });
  }, []);

  return (
    <div {...stylex.props(styles.page)}>
      {data.insufficient ? <InsufficientNotice data={data} /> : <SummaryCard data={data} />}
      <DiagnosisList data={data} onGoToOverdue={goToOverdue} onOpenProject={onOpenProject} />
      <OverdueSection
        data={data}
        sectionRef={overdueRef}
        pendingTaskIds={pendingTaskIds}
        onMoveToToday={onMoveToToday}
        onComplete={onComplete}
        onOpenTask={onOpenTask}
      />
      {data.insufficient ? null : <EvidenceCharts data={data} />}
    </div>
  );
}

/** 표본 부족 — 요약·차트 대신 안내. 밀린 일은 그대로 아래에 보인다. */
function InsufficientNotice({ data }: { data: TaskInsightsResponse }) {
  const t = useT();
  return (
    <Surface tone="surface" radius="2xl" elevation="card" padding="lg" role="status">
      <div {...stylex.props(styles.stateBox, styles.noticeBox)}>
        <ChartColumn size={36} {...stylex.props(styles.stateIcon)} aria-hidden />
        <Text variant="bodyLgStrong" tone="secondary" align="center">
          {t.insights.insufficient.title}
        </Text>
        <Text variant="bodySm" tone="tertiary" align="center">
          {t.insights.insufficient.description({ days: data.period.days, count: data.summary.plannedCount })}
        </Text>
      </div>
    </Surface>
  );
}
