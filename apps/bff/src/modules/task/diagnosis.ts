import type { Insight, InsightKind, Task, TaskInsightsResponse } from '@tooday/shared';
import { pointsBetween, rateOf, type Tally, tally } from '#bff/modules/task/tally';

// ── 진단 룰 상수 (T050 스펙 4절) ───────────────────────────────────────

/** 비교 그룹(시간대·요일·긴/짧은 일정·과부하/보통 날·프로젝트)마다 필요한 최소 태스크 수 */
const MIN_GROUP_SAMPLE = 5;
/** 격차 기준(퍼센트포인트) — 이 값 이상 낮으면 발동 */
const GAP_POINTS = 20;
/** 과부하 기준 — 계획 분 합이 이 값을 '초과'하는 날 */
const OVERLOAD_MINUTES = 480;
/** 과부하 룰이 평가되려면 과부하 날이 이만큼 있어야 한다 */
const MIN_OVERLOAD_DAYS = 2;
/** 긴 일정 기준 — duration_min이 이 값 '이상' */
const LONG_TASK_MINUTES = 90;
/** 멈춘 프로젝트 기준 — 완료율이 이 값 '미만' */
const STALLED_RATE = 0.4;
/** 추세 기준(퍼센트포인트) — |delta| 이 값 이상 */
const TREND_POINTS = 10;
/** 밀린 일이 이 값 이상이면 critical */
const OVERDUE_CRITICAL_COUNT = 5;
/** 응답에 싣는 진단 최대 개수 */
const MAX_INSIGHTS = 5;

type Daily = TaskInsightsResponse['daily'][number];
type ProjectRow = TaskInsightsResponse['byProject'][number];

export interface TaskPatterns
  extends Pick<TaskInsightsResponse, 'daily' | 'byWeekday' | 'byTimeBucket' | 'byProject'>,
    Pick<TaskInsightsResponse['summary'], 'completionRateDelta'> {
  tasks: readonly Task[];
  overallRate: number;
}

type Diagnosis<K extends InsightKind> = Extract<Insight, { kind: K }>;
type PatternRules = { [K in Exclude<InsightKind, 'overdue'>]: (patterns: TaskPatterns) => Diagnosis<K> | null };

function hasEnoughSample<T extends { plannedCount: number; completionRate: number | null }>(
  row: T,
): row is T & { completionRate: number } {
  return row.plannedCount >= MIN_GROUP_SAMPLE && row.completionRate !== null;
}

function isNamedProject<T extends ProjectRow>(row: T): row is T & { projectId: string; name: string } {
  return row.projectId !== null && row.name !== null;
}

function sampledRate(group: Tally): number | null {
  return group.planned < MIN_GROUP_SAMPLE ? null : rateOf(group);
}

/** 그룹 비율이 기준보다 GAP_POINTS 이상 낮은가 */
function isWeakerBy(groupRate: number, baseRate: number): boolean {
  return pointsBetween(baseRate, groupRate) >= GAP_POINTS;
}

/** 그룹 비율이 기준 이상인가 — 차이(퍼센트포인트)를 소수 1자리로 반올림해 부동소수 오차를 줄인다 */
function isAtLeast(rate: number, baseRate: number): boolean {
  return pointsBetween(rate, baseRate) >= 0;
}

/** 비율이 가장 낮은 행 — 동률이면 앞의 것 */
function weakest<T extends { completionRate: number }>(rows: readonly T[]): T | null {
  return rows.reduce<T | null>((worst, row) => (worst && worst.completionRate <= row.completionRate ? worst : row), null);
}

/** 비율이 가장 높은 행 — 동률이면 앞의 것 */
function strongest<T extends { completionRate: number }>(rows: readonly T[]): T | null {
  return rows.reduce<T | null>((best, row) => (best && best.completionRate >= row.completionRate ? best : row), null);
}

function isOverloaded(day: Daily): boolean {
  return day.plannedMinutes > OVERLOAD_MINUTES;
}

function tallyDays(days: readonly Daily[]): Tally {
  return {
    planned: days.reduce((sum, day) => sum + day.plannedCount, 0),
    done: days.reduce((sum, day) => sum + day.doneCount, 0),
  };
}

const PATTERN_RULES: PatternRules = {
  /** 계획 분 합 > 480인 날 ≥ 2일, 그 날들의 완료율이 나머지 날(태스크 있는 날)보다 20%p 이상 낮음 */
  overload({ daily }) {
    const overloadDays = daily.filter(isOverloaded);
    const normalDays = daily.filter((day) => day.plannedCount > 0 && !isOverloaded(day));
    const overloadRate = sampledRate(tallyDays(overloadDays));
    const normalRate = sampledRate(tallyDays(normalDays));
    if (overloadDays.length < MIN_OVERLOAD_DAYS || overloadRate === null || normalRate === null) return null;
    if (!isWeakerBy(overloadRate, normalRate)) return null;
    return {
      kind: 'overload',
      severity: 'warning',
      params: { thresholdHours: OVERLOAD_MINUTES / 60, overloadRate, normalRate, days: overloadDays.length },
    };
  },

  /**
   * 표본 ≥5인 시간대가 2개 이상일 때, 네 조건을 모두 충족해야 발동한다:
   * (1) 최저가 전체보다 ≥20%p 낮음 (2) 최고-최저 ≥20%p (3) bucket !== bestBucket (4) 최고 ≥ 전체.
   * (4)는 표본 부족 시간대가 전체를 끌어올려 약한 시간대를 권하는 것을 막는다. 경계는 전부 '이상'.
   */
  weakTime({ byTimeBucket, overallRate }) {
    const sampled = byTimeBucket.filter(hasEnoughSample);
    const worst = weakest(sampled);
    const best = strongest(sampled);
    if (!worst || !best || worst.bucket === best.bucket) return null;
    const rate = worst.completionRate;
    const bestRate = best.completionRate;
    if (!isWeakerBy(rate, overallRate) || !isWeakerBy(rate, bestRate) || !isAtLeast(bestRate, overallRate)) return null;
    return {
      kind: 'weakTime',
      severity: 'warning',
      params: { bucket: worst.bucket, rate, overallRate, bestBucket: best.bucket },
    };
  },

  /** 표본 충분한 요일 중 최저가 전체보다 20%p 이상 낮음 */
  weakWeekday({ byWeekday, overallRate }) {
    const worst = weakest(byWeekday.filter(hasEnoughSample));
    if (!worst || !isWeakerBy(worst.completionRate, overallRate)) return null;
    return {
      kind: 'weakWeekday',
      severity: 'warning',
      params: { weekday: worst.weekday, rate: worst.completionRate, overallRate },
    };
  },

  /** duration ≥ 90 그룹이 < 90 그룹보다 20%p 이상 낮음 */
  longTask({ tasks }) {
    const longRate = sampledRate(tally(tasks.filter((task) => task.durationMin >= LONG_TASK_MINUTES)));
    const shortRate = sampledRate(tally(tasks.filter((task) => task.durationMin < LONG_TASK_MINUTES)));
    if (longRate === null || shortRate === null || !isWeakerBy(longRate, shortRate)) return null;
    return { kind: 'longTask', severity: 'warning', params: { minutes: LONG_TASK_MINUTES, longRate, shortRate } };
  },

  /** planned ≥ 5 && 완료율 < 40%인 프로젝트 중 가장 낮은 1개 (이름을 아는 프로젝트만) */
  stalledProject({ byProject }) {
    const worst = weakest(byProject.filter(hasEnoughSample).filter(isNamedProject));
    if (!worst || worst.completionRate >= STALLED_RATE) return null;
    return {
      kind: 'stalledProject',
      severity: 'warning',
      params: { projectId: worst.projectId, name: worst.name, rate: worst.completionRate },
    };
  },

  improving({ completionRateDelta: delta }) {
    if (delta === null || delta < TREND_POINTS) return null;
    return { kind: 'improving', severity: 'positive', params: { delta } };
  },

  declining({ completionRateDelta: delta }) {
    if (delta === null || delta > -TREND_POINTS) return null;
    return { kind: 'declining', severity: 'warning', params: { delta } };
  },
};

function diagnoseOverdue(count: number): Diagnosis<'overdue'> | null {
  if (count < 1) return null;
  return { kind: 'overdue', severity: count >= OVERDUE_CRITICAL_COUNT ? 'critical' : 'warning', params: { count } };
}

const SEVERITY_ORDER = { critical: 0, warning: 1, positive: 2 } as const satisfies Record<Insight['severity'], number>;

export function diagnose({ overdueCount, patterns }: { overdueCount: number; patterns: TaskPatterns | null }): Insight[] {
  const found = [diagnoseOverdue(overdueCount), ...(patterns ? Object.values(PATTERN_RULES).map((rule) => rule(patterns)) : [])];
  return found
    .filter((insight) => insight !== null)
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity])
    .slice(0, MAX_INSIGHTS);
}
