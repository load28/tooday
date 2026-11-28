import type { InsightPeriod, TaskInsightsResponse } from '@tooday/shared';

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

/** 스텁 — 실제 화면은 후속 커밋에서 채운다. 컨테이너가 props 타입만 먼저 import할 수 있게 둔다. */
export function InsightsView(_props: InsightsViewProps) {
  return null;
}
