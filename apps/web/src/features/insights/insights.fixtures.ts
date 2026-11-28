import type { InsightPeriod, Task, TaskInsightsResponse } from '@tooday/shared';

/**
 * InsightsView 개발·테스트·스크린샷용 픽스처 — 서버(`task.insights`) 응답과 같은 계약 타입이다.
 * 오늘은 2026-11-28 고정, 지표 창은 오늘을 뺀 직전 N일이다.
 */

const TODAY = '2026-11-28';
const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(iso: string, delta: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
}

const WINDOW_END = addDays(TODAY, -1);

function period(days: InsightPeriod) {
  return { from: addDays(TODAY, -days), to: WINDOW_END, days };
}

/** 창의 모든 날짜를 오름차순으로 — 빈 날 포함. 값은 결정적인 의사 패턴이다. */
function daily(days: InsightPeriod, shape: (index: number) => { planned: number; done: number }) {
  return Array.from({ length: days }, (_, index) => {
    const { planned, done } = shape(index);
    return {
      date: addDays(TODAY, -days + index),
      plannedCount: planned,
      doneCount: Math.min(done, planned),
      plannedMinutes: planned * 55,
    };
  });
}

function sumOf(rows: { plannedCount: number; doneCount: number; plannedMinutes: number }[]) {
  return rows.reduce(
    (acc, row) => ({
      planned: acc.planned + row.plannedCount,
      done: acc.done + row.doneCount,
      minutes: acc.minutes + row.plannedMinutes,
    }),
    { planned: 0, done: 0, minutes: 0 },
  );
}

const WEEKDAYS = [
  { weekday: 0, plannedCount: 14, doneCount: 11 },
  { weekday: 1, plannedCount: 13, doneCount: 9 },
  { weekday: 2, plannedCount: 15, doneCount: 11 },
  { weekday: 3, plannedCount: 12, doneCount: 8 },
  { weekday: 4, plannedCount: 16, doneCount: 5 },
  { weekday: 5, plannedCount: 6, doneCount: 3 },
  { weekday: 6, plannedCount: 0, doneCount: 0 },
] as const;

const BUCKETS = [
  { bucket: 'dawn', plannedCount: 0, doneCount: 0 },
  { bucket: 'morning', plannedCount: 31, doneCount: 26 },
  { bucket: 'afternoon', plannedCount: 28, doneCount: 18 },
  { bucket: 'evening', plannedCount: 17, doneCount: 3 },
] as const;

const rateOf = (done: number, planned: number) => (planned === 0 ? null : done / planned);

function task(index: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `overdue-${index}`,
    projectId: index % 3 === 0 ? 'p-work' : index % 3 === 1 ? 'p-study' : null,
    title: `밀린 일정 ${index + 1}`,
    date: addDays(TODAY, -1 - (index % 12)),
    startAt: '09:00',
    durationMin: 60,
    status: 'todo',
    version: 1,
    ...overrides,
  };
}

const PROJECTS = [
  { projectId: 'p-work', name: '업무', color: 'blue' as const, plannedCount: 30, doneCount: 24 },
  { projectId: 'p-study', name: '영어 공부', color: 'violet' as const, plannedCount: 22, doneCount: 7 },
  { projectId: 'p-health', name: '운동', color: 'mint' as const, plannedCount: 12, doneCount: 9 },
  { projectId: 'p-home', name: '집안일', color: 'amber' as const, plannedCount: 8, doneCount: 6 },
  {
    projectId: 'p-side',
    name: '사이드 프로젝트 이름이 아주 길어지는 경우',
    color: 'pink' as const,
    plannedCount: 6,
    doneCount: 2,
  },
  { projectId: 'p-misc', name: '기타', color: 'gray' as const, plannedCount: 4, doneCount: 4 },
  { projectId: null, name: null, color: null, plannedCount: 3, doneCount: 1 },
];

const byProject = PROJECTS.map((p) => ({ ...p, completionRate: rateOf(p.doneCount, p.plannedCount) }));
const byWeekday = WEEKDAYS.map((w) => ({ ...w, completionRate: rateOf(w.doneCount, w.plannedCount) }));
const byTimeBucket = BUCKETS.map((b) => ({ ...b, completionRate: rateOf(b.doneCount, b.plannedCount) }));

function buildSufficient(days: InsightPeriod): TaskInsightsResponse {
  const rows = daily(days, (index) => {
    const planned = index % 7 === 6 ? 0 : 2 + ((index * 5) % 4);
    return { planned, done: Math.round(planned * (0.4 + ((index * 3) % 5) * 0.12)) };
  });
  const total = sumOf(rows);
  const overdueTasks = [
    task(0, { title: '분기 보고서 초안 정리하고 팀에 공유하기 (제목이 아주 길어서 잘리는 경우)' }),
    task(1),
    task(2, { status: 'doing' }),
    task(3),
    task(4),
    task(5),
  ];
  return {
    period: period(days),
    insufficient: false,
    summary: {
      plannedCount: total.planned,
      doneCount: total.done,
      completionRate: rateOf(total.done, total.planned),
      plannedMinutes: total.minutes,
      doneMinutes: Math.round(total.minutes * 0.62),
      completionRateDelta: -12,
    },
    daily: rows,
    byWeekday,
    byTimeBucket,
    byProject,
    insights: [
      { kind: 'overdue', severity: 'critical', params: { count: 6 } },
      { kind: 'overload', severity: 'warning', params: { thresholdHours: 8, overloadRate: 0.31, normalRate: 0.72, days: 3 } },
      {
        kind: 'weakTime',
        severity: 'warning',
        params: { bucket: 'evening', rate: 0.18, overallRate: 0.62, bestBucket: 'morning' },
      },
      { kind: 'stalledProject', severity: 'warning', params: { projectId: 'p-study', name: '영어 공부', rate: 0.32 } },
      { kind: 'declining', severity: 'warning', params: { delta: -12 } },
    ],
    overdue: { count: overdueTasks.length, tasks: overdueTasks },
  };
}

/** 표본 충분 · 진단 5개(critical 포함) · 밀린 일 6개 · 28일 */
export const sufficientFixture: TaskInsightsResponse = buildSufficient(28);

/** 같은 응답의 7일 창 — 막대 7개 레이아웃 확인용 */
export const sufficient7Fixture: TaskInsightsResponse = buildSufficient(7);

/** 표본 부족(창 내 태스크 < 10) — 차트·진단 대신 안내, overdue만 평가된다 */
export const insufficientFixture: TaskInsightsResponse = {
  period: period(28),
  insufficient: true,
  summary: {
    plannedCount: 4,
    doneCount: 2,
    completionRate: 0.5,
    plannedMinutes: 240,
    doneMinutes: 120,
    completionRateDelta: null,
  },
  daily: daily(28, (index) =>
    index === 20 ? { planned: 2, done: 1 } : index === 25 ? { planned: 2, done: 1 } : { planned: 0, done: 0 },
  ),
  byWeekday: WEEKDAYS.map((w) => ({ weekday: w.weekday, plannedCount: 0, doneCount: 0, completionRate: null })),
  byTimeBucket: BUCKETS.map((b) => ({ bucket: b.bucket, plannedCount: 0, doneCount: 0, completionRate: null })),
  byProject: [],
  insights: [{ kind: 'overdue', severity: 'warning', params: { count: 2 } }],
  overdue: { count: 2, tasks: [task(0), task(1)] },
};

/** 표본 충분 · 진단 없음 · 밀린 일 없음 — "특별한 문제 패턴이 없어요" 긍정 상태 */
export const noIssuesFixture: TaskInsightsResponse = (() => {
  const rows = daily(28, (index) => ({
    planned: index % 7 === 6 ? 0 : 2,
    done: index % 7 === 6 ? 0 : 2 - (index % 9 === 0 ? 1 : 0),
  }));
  const total = sumOf(rows);
  return {
    period: period(28),
    insufficient: false,
    summary: {
      plannedCount: total.planned,
      doneCount: total.done,
      completionRate: rateOf(total.done, total.planned),
      plannedMinutes: total.minutes,
      doneMinutes: Math.round(total.minutes * 0.9),
      completionRateDelta: 3,
    },
    daily: rows,
    byWeekday: WEEKDAYS.map((w) => ({ ...w, plannedCount: 7, doneCount: 6, completionRate: 6 / 7 })),
    byTimeBucket: BUCKETS.map((b) => ({ ...b, plannedCount: 12, doneCount: 11, completionRate: 11 / 12 })),
    byProject: byProject
      .slice(0, 3)
      .map((p) => ({ ...p, doneCount: p.plannedCount - 1, completionRate: (p.plannedCount - 1) / p.plannedCount })),
    insights: [],
    overdue: { count: 0, tasks: [] },
  };
})();

/** 밀린 일 21개 이상 — 계약상 tasks는 20개까지, count는 전체. '외 1개' 확인용 */
export const manyOverdueFixture: TaskInsightsResponse = {
  ...sufficientFixture,
  insights: [{ kind: 'overdue', severity: 'critical', params: { count: 21 } }, ...sufficientFixture.insights.slice(1, 3)],
  overdue: {
    count: 21,
    tasks: Array.from({ length: 20 }, (_, index) => task(index)),
  },
};

export const insightsFixtures = {
  sufficient: sufficientFixture,
  sufficient7: sufficient7Fixture,
  insufficient: insufficientFixture,
  noIssues: noIssuesFixture,
  manyOverdue: manyOverdueFixture,
} as const;
