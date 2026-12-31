import * as v from 'valibot';
import { isoDateRequestSchema, isoDateSchema } from './fields';
import { projectColorSchema } from './project';
import { taskSchema } from './task';

// ── 패턴 인사이트 (T050) ─────────────────────────────────────────────
// 인사이트는 Task 컬렉션 범위가 아니라 서버 집계 Query다 — taskScopeSchema에 넣지 않는다.

const int0 = v.pipe(v.number(), v.integer(), v.minValue(0));

export const INSIGHT_PERIODS = [7, 28] as const;

export const taskInsightsRequestSchema = v.object({
  today: isoDateRequestSchema, // 클라이언트 로컬 오늘
  days: v.picklist(INSIGHT_PERIODS),
});

const ratio = v.pipe(v.number(), v.minValue(0), v.maxValue(1));
const rate = v.nullable(ratio); // 표본 0이면 null
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const; // 0=월 … 6=일
const weekday = v.picklist(WEEKDAYS);

export const TIME_BUCKETS = ['dawn', 'morning', 'afternoon', 'evening'] as const;
// dawn 00:00–04:59, morning 05:00–11:59, afternoon 12:00–17:59, evening 18:00–23:59 (start_at 기준)
const timeBucket = v.picklist(TIME_BUCKETS);

function insightOf<Kind extends string, Params extends v.ObjectEntries>(kind: Kind, params: Params) {
  return v.object({
    kind: v.literal(kind),
    severity: v.picklist(['critical', 'warning', 'positive']),
    params: v.object(params),
  });
}

// 문구는 웹 i18n이 kind + params로 조립한다 (서버는 문자열을 만들지 않는다)
export const insightSchema = v.variant('kind', [
  insightOf('overdue', { count: int0 }),
  insightOf('overload', { thresholdHours: v.number(), overloadRate: ratio, normalRate: ratio, days: int0 }),
  insightOf('weakTime', { bucket: timeBucket, rate: ratio, overallRate: ratio, bestBucket: timeBucket }),
  insightOf('weakWeekday', { weekday, rate: ratio, overallRate: ratio }),
  insightOf('longTask', { minutes: int0, longRate: ratio, shortRate: ratio }),
  insightOf('stalledProject', { projectId: v.string(), name: v.string(), rate: ratio }),
  insightOf('improving', { delta: v.number() }),
  insightOf('declining', { delta: v.number() }),
]);

export const taskInsightsResponseSchema = v.object({
  period: v.object({ from: isoDateSchema, to: isoDateSchema, days: v.picklist(INSIGHT_PERIODS) }),
  /** 표본 부족 — 지표 창 내 태스크 < 10 이면 true. 웹은 차트 대신 안내 상태를 보여준다 (overdue는 그래도 표시) */
  insufficient: v.boolean(),
  summary: v.object({
    plannedCount: int0,
    doneCount: int0,
    completionRate: rate,
    plannedMinutes: int0,
    doneMinutes: int0,
    /** 직전 동일 길이 기간 대비 완료율 차이(퍼센트포인트, -100..100). 직전 기간 표본 < 5면 null */
    completionRateDelta: v.nullable(v.number()),
  }),
  /** 창의 모든 날짜, 빈 날 포함, 오름차순 */
  daily: v.array(v.object({ date: isoDateSchema, plannedCount: int0, doneCount: int0, plannedMinutes: int0 })),
  /** 0=월 … 6=일, 길이 7 */
  byWeekday: v.array(
    v.object({
      weekday,
      plannedCount: int0,
      doneCount: int0,
      completionRate: rate,
    }),
  ),
  /** 길이 4, TIME_BUCKETS 순서 */
  byTimeBucket: v.array(v.object({ bucket: timeBucket, plannedCount: int0, doneCount: int0, completionRate: rate })),
  /** plannedCount desc, 프로젝트 없음은 projectId null */
  byProject: v.array(
    v.object({
      projectId: v.nullable(v.string()),
      name: v.nullable(v.string()),
      color: v.nullable(projectColorSchema),
      plannedCount: int0,
      doneCount: int0,
      completionRate: rate,
    }),
  ),
  /** severity 순(critical → warning → positive), 최대 5개 */
  insights: v.array(insightSchema),
  /** date < today && status != done, date asc, 최대 20개(count는 전체) */
  overdue: v.object({ count: int0, tasks: v.array(taskSchema) }),
});

export type TaskInsightsRequest = v.InferOutput<typeof taskInsightsRequestSchema>;
export type TaskInsightsResponse = v.InferOutput<typeof taskInsightsResponseSchema>;
export type Insight = v.InferOutput<typeof insightSchema>;
export type InsightKind = Insight['kind'];
export type InsightPeriod = (typeof INSIGHT_PERIODS)[number];
export type TimeBucket = (typeof TIME_BUCKETS)[number];
export type Weekday = (typeof WEEKDAYS)[number];
