import type { TaskInsightsResponse } from '@tooday/shared';

/** 테스트용 최소 인사이트 응답 — 표본이 없는 새 사용자. 계약(taskInsightsResponseSchema)을 그대로 만족한다. */
export const EMPTY_INSIGHTS: TaskInsightsResponse = {
  period: { from: '2026-08-01', to: '2026-08-28', days: 28 },
  insufficient: true,
  summary: { plannedCount: 0, doneCount: 0, completionRate: null, plannedMinutes: 0, doneMinutes: 0, completionRateDelta: null },
  daily: [],
  byWeekday: [],
  byTimeBucket: [],
  byProject: [],
  insights: [],
  overdue: { count: 0, tasks: [] },
};
