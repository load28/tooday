import type { InsightPeriod, TaskInsightsResponse } from '@tooday/shared';
import { TIME_BUCKETS } from '@tooday/shared';

/** date에 days일을 더한 'YYYY-MM-DD' — BFF `addDays`와 같이 UTC 자정 산술이라 TZ에 안 흔들린다 */
function addDays(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * 표본이 없는 인사이트 응답.
 * BFF `analyzeTaskPatterns`와 같이 daily는 days개(창의 모든 날짜, 빈 날 포함), byWeekday는 7개(0=월 … 6=일),
 * byTimeBucket는 TIME_BUCKETS 4개다. 카운트는 0, 비율은 null.
 */
export function emptyInsights({ today, days }: { today: string; days: InsightPeriod }): TaskInsightsResponse {
  const from = addDays(today, -days);
  const to = addDays(today, -1);
  return {
    period: { from, to, days },
    insufficient: true,
    summary: {
      plannedCount: 0,
      doneCount: 0,
      completionRate: null,
      plannedMinutes: 0,
      doneMinutes: 0,
      completionRateDelta: null,
    },
    daily: Array.from({ length: days }, (_, offset) => ({
      date: addDays(from, offset),
      plannedCount: 0,
      doneCount: 0,
      plannedMinutes: 0,
    })),
    byWeekday: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      plannedCount: 0,
      doneCount: 0,
      completionRate: null,
    })),
    byTimeBucket: TIME_BUCKETS.map((bucket) => ({
      bucket,
      plannedCount: 0,
      doneCount: 0,
      completionRate: null,
    })),
    byProject: [],
    insights: [],
    overdue: { count: 0, tasks: [] },
  };
}

/** 테스트 기본값 — 표본 없는 28일 창 (today = 2026-08-29 → [2026-08-01, 2026-08-28]) */
export const EMPTY_INSIGHTS = emptyInsights({ today: '2026-08-29', days: 28 });
