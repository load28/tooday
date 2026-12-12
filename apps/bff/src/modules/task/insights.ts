import type { Insight, InsightPeriod, Project, Task, TaskInsightsResponse, TimeBucket } from '@tooday/shared';
import { TIME_BUCKETS } from '@tooday/shared';

// ── 진단 룰 상수 (T050 스펙 4절) ───────────────────────────────────────

/** 지표 창 내 태스크가 이보다 적으면 표본 부족 — overdue만 평가한다 */
export const INSUFFICIENT_SAMPLE = 10;
/** 비교 그룹(시간대·요일·긴/짧은 일정·과부하/보통 날·프로젝트)마다 필요한 최소 태스크 수 */
export const MIN_GROUP_SAMPLE = 5;
/** 직전 기간 표본이 이보다 적으면 completionRateDelta = null */
export const MIN_PREV_SAMPLE = 5;
/** 격차 기준(퍼센트포인트) — 이 값 이상 낮으면 발동 */
export const GAP_POINTS = 20;
/** 과부하 기준 — 계획 분 합이 이 값을 '초과'하는 날 */
export const OVERLOAD_MINUTES = 480;
/** 과부하 룰이 평가되려면 과부하 날이 이만큼 있어야 한다 */
export const MIN_OVERLOAD_DAYS = 2;
/** 긴 일정 기준 — duration_min이 이 값 '이상' */
export const LONG_TASK_MINUTES = 90;
/** 멈춘 프로젝트 기준 — 완료율이 이 값 '미만' */
export const STALLED_RATE = 0.4;
/** 추세 기준(퍼센트포인트) — |delta| 이 값 이상 */
export const TREND_POINTS = 10;
/** 밀린 일이 이 값 이상이면 critical */
export const OVERDUE_CRITICAL_COUNT = 5;
/** 응답에 싣는 진단 최대 개수 */
export const MAX_INSIGHTS = 5;
/** 응답에 싣는 밀린 일 최대 개수 (count는 전체) */
export const OVERDUE_LIMIT = 20;

// ── 날짜 유틸 — 'YYYY-MM-DD' 문자열 기준, UTC Date로 ±일 계산 (TZ 무관) ─────

function parseIsoDate(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year as number, (month as number) - 1, day as number);
}

/** date에 days일을 더한 'YYYY-MM-DD' (음수면 뺀다) */
export function addDays(date: string, days: number): string {
  return new Date(parseIsoDate(date) + days * 86_400_000).toISOString().slice(0, 10);
}

/** 0=월 … 6=일 */
export function weekdayOf(date: string): number {
  return (new Date(parseIsoDate(date)).getUTCDay() + 6) % 7;
}

/** start_at 'HH:mm' → 시간대. dawn 00–04, morning 05–11, afternoon 12–17, evening 18–23 */
export function timeBucketOf(startAt: string): TimeBucket {
  const hour = Number(startAt.slice(0, 2));
  if (hour < 5) return 'dawn';
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

export interface InsightWindows {
  /** 지표 창 [today - days, today - 1] */
  current: { from: string; to: string };
  /** 직전 동일 길이 기간 [today - 2·days, today - days - 1] */
  previous: { from: string; to: string };
}

/** 오늘 제외 지표 창과 직전 기간 — 어댑터 조회 범위는 previous.from ~ current.to */
export function insightWindows(today: string, days: InsightPeriod): InsightWindows {
  return {
    current: { from: addDays(today, -days), to: addDays(today, -1) },
    previous: { from: addDays(today, -2 * days), to: addDays(today, -days - 1) },
  };
}

// ── 집계 ─────────────────────────────────────────────────────────────

interface Tally {
  planned: number;
  done: number;
}

function tally(tasks: readonly Task[]): Tally {
  let done = 0;
  for (const task of tasks) if (task.status === 'done') done += 1;
  return { planned: tasks.length, done };
}

function rateOf({ planned, done }: Tally): number | null {
  return planned === 0 ? null : done / planned;
}

function hasEnoughSample<T extends { plannedCount: number; completionRate: number | null }>(
  row: T,
): row is T & { completionRate: number } {
  return row.plannedCount >= MIN_GROUP_SAMPLE && row.completionRate !== null;
}

/** 두 비율의 차이를 퍼센트포인트로 — 부동소수 오차로 경계(20, 10)가 어긋나지 않게 소수 1자리로 반올림 */
function pointsBetween(a: number, b: number): number {
  return Math.round((a - b) * 1000) / 10;
}

/** 그룹 비율이 기준보다 GAP_POINTS 이상 낮은가 */
function isWeakerBy(groupRate: number, baseRate: number): boolean {
  return pointsBetween(baseRate, groupRate) >= GAP_POINTS;
}

/** 그룹 비율이 기준 이상인가 — 차이(퍼센트포인트)를 소수 1자리로 반올림해 부동소수 오차를 줄인다 */
function isAtLeast(rate: number, baseRate: number): boolean {
  return pointsBetween(rate, baseRate) >= 0;
}

const SEVERITY_ORDER = { critical: 0, warning: 1, positive: 2 } as const;
const KIND_ORDER = [
  'overdue',
  'overload',
  'weakTime',
  'weakWeekday',
  'longTask',
  'stalledProject',
  'improving',
  'declining',
] as const satisfies readonly Insight['kind'][];

export interface AnalyzeTaskPatternsInput {
  /** 지표 창 태스크 — 창 밖 날짜가 섞여 있어도 걸러낸다 */
  tasks: readonly Task[];
  /** 직전 기간 태스크 — 창 밖 날짜가 섞여 있어도 걸러낸다 */
  prevTasks: readonly Task[];
  /** 밀린 일 (date asc) — 앞에서 OVERDUE_LIMIT개만 싣는다 */
  overdue: readonly Task[];
  /** 밀린 일 전체 개수 */
  overdueCount: number;
  projects: readonly Project[];
  /** 클라이언트 로컬 오늘 'YYYY-MM-DD' */
  today: string;
  days: InsightPeriod;
}

type Summary = TaskInsightsResponse['summary'];
type Daily = TaskInsightsResponse['daily'][number];
type WeekdayRow = TaskInsightsResponse['byWeekday'][number];
type BucketRow = TaskInsightsResponse['byTimeBucket'][number];
type ProjectRow = TaskInsightsResponse['byProject'][number];

function isNamedProject<T extends ProjectRow>(row: T): row is T & { projectId: string; name: string } {
  return row.projectId !== null && row.name !== null;
}

/** 기간 내 태스크로 패턴을 집계하고 룰 기반 진단을 만든다 — 순수 함수 (스펙 3·4절) */
export function analyzeTaskPatterns(input: AnalyzeTaskPatternsInput): TaskInsightsResponse {
  const { today, days, projects, overdueCount } = input;
  const windows = insightWindows(today, days);
  const inRange = (range: { from: string; to: string }) => (task: Task) => task.date >= range.from && task.date <= range.to;
  const tasks = input.tasks.filter(inRange(windows.current));
  const prevTasks = input.prevTasks.filter(inRange(windows.previous));

  const overall = tally(tasks);
  const overallRate = rateOf(overall);
  const prev = tally(prevTasks);
  const prevRate = rateOf(prev);

  const summary: Summary = {
    plannedCount: overall.planned,
    doneCount: overall.done,
    completionRate: overallRate,
    plannedMinutes: tasks.reduce((sum, task) => sum + task.durationMin, 0),
    doneMinutes: tasks.reduce((sum, task) => sum + (task.status === 'done' ? task.durationMin : 0), 0),
    completionRateDelta:
      prev.planned < MIN_PREV_SAMPLE || overallRate === null || prevRate === null ? null : pointsBetween(overallRate, prevRate),
  };

  // 일별 — 창의 모든 날짜(빈 날 포함), 오름차순
  const tasksByDate = groupBy(tasks, (task) => task.date);
  const daily: Daily[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = addDays(windows.current.from, offset);
    const dayTasks = tasksByDate.get(date) ?? [];
    const { planned, done } = tally(dayTasks);
    daily.push({
      date,
      plannedCount: planned,
      doneCount: done,
      plannedMinutes: dayTasks.reduce((sum, task) => sum + task.durationMin, 0),
    });
  }

  const tasksByWeekday = groupBy(tasks, (task) => weekdayOf(task.date));
  const byWeekday: WeekdayRow[] = Array.from({ length: 7 }, (_, weekday) => {
    const group = tally(tasksByWeekday.get(weekday) ?? []);
    return { weekday, plannedCount: group.planned, doneCount: group.done, completionRate: rateOf(group) };
  });

  const tasksByBucket = groupBy(tasks, (task) => timeBucketOf(task.startAt));
  const byTimeBucket: BucketRow[] = TIME_BUCKETS.map((bucket) => {
    const group = tally(tasksByBucket.get(bucket) ?? []);
    return { bucket, plannedCount: group.planned, doneCount: group.done, completionRate: rateOf(group) };
  });

  const projectById = new Map(projects.map((project) => [project.id, project]));
  const byProject: ProjectRow[] = [...groupBy(tasks, (task) => task.projectId).entries()]
    .map(([projectId, group]) => {
      const project = projectId === null ? undefined : projectById.get(projectId);
      const counts = tally(group);
      return {
        projectId,
        name: project?.name ?? null,
        color: project?.color ?? null,
        plannedCount: counts.planned,
        doneCount: counts.done,
        completionRate: rateOf(counts),
      };
    })
    // plannedCount desc, 동률이면 프로젝트 없음은 뒤로, 나머지는 이름·id 순 (결정적 순서)
    .sort(
      (a, b) =>
        b.plannedCount - a.plannedCount ||
        Number(a.projectId === null) - Number(b.projectId === null) ||
        (a.name ?? '').localeCompare(b.name ?? '') ||
        (a.projectId ?? '').localeCompare(b.projectId ?? ''),
    );

  const insights: Insight[] = [];

  if (overdueCount >= 1) {
    insights.push({
      kind: 'overdue',
      severity: overdueCount >= OVERDUE_CRITICAL_COUNT ? 'critical' : 'warning',
      params: { count: overdueCount },
    });
  }

  const insufficient = overall.planned < INSUFFICIENT_SAMPLE;
  if (!insufficient && overallRate !== null) {
    // overload — 계획 분 합 > 480인 날 ≥ 2일, 그 날들의 완료율이 나머지 날(태스크 있는 날)보다 20%p 이상 낮음
    const overloadDays = daily.filter((day) => day.plannedMinutes > OVERLOAD_MINUTES);
    const normalDays = daily.filter((day) => day.plannedCount > 0 && day.plannedMinutes <= OVERLOAD_MINUTES);
    const sumTally = (rows: Daily[]): Tally => ({
      planned: rows.reduce((sum, day) => sum + day.plannedCount, 0),
      done: rows.reduce((sum, day) => sum + day.doneCount, 0),
    });
    const overloadTally = sumTally(overloadDays);
    const normalTally = sumTally(normalDays);
    if (
      overloadDays.length >= MIN_OVERLOAD_DAYS &&
      overloadTally.planned >= MIN_GROUP_SAMPLE &&
      normalTally.planned >= MIN_GROUP_SAMPLE
    ) {
      const overloadRate = overloadTally.done / overloadTally.planned;
      const normalRate = normalTally.done / normalTally.planned;
      if (isWeakerBy(overloadRate, normalRate)) {
        insights.push({
          kind: 'overload',
          severity: 'warning',
          params: { thresholdHours: OVERLOAD_MINUTES / 60, overloadRate, normalRate, days: overloadDays.length },
        });
      }
    }

    // weakTime — 표본 ≥5인 시간대가 2개 이상일 때, 네 조건을 모두 충족해야 발동한다:
    // (1) 최저가 전체보다 ≥20%p 낮음 (2) 최고-최저 ≥20%p (3) bucket !== bestBucket (4) 최고 ≥ 전체.
    // (4)는 표본 부족 시간대가 전체를 끌어올려 약한 시간대를 권하는 것을 막는다. 경계는 전부 '이상'.
    const eligibleBuckets = byTimeBucket.filter(hasEnoughSample);
    if (eligibleBuckets.length >= 2) {
      const worst = minBy(eligibleBuckets, (row) => row.completionRate);
      const best = maxBy(eligibleBuckets, (row) => row.completionRate);
      const rate = worst.completionRate;
      const bestRate = best.completionRate;
      if (
        isWeakerBy(rate, overallRate) &&
        isWeakerBy(rate, bestRate) &&
        worst.bucket !== best.bucket &&
        isAtLeast(bestRate, overallRate)
      ) {
        insights.push({
          kind: 'weakTime',
          severity: 'warning',
          params: { bucket: worst.bucket, rate, overallRate, bestBucket: best.bucket },
        });
      }
    }

    // weakWeekday — 표본 충분한 요일 중 최저가 전체보다 20%p 이상 낮음
    const eligibleWeekdays = byWeekday.filter(hasEnoughSample);
    if (eligibleWeekdays.length >= 1) {
      const worst = minBy(eligibleWeekdays, (row) => row.completionRate);
      const rate = worst.completionRate;
      if (isWeakerBy(rate, overallRate)) {
        insights.push({ kind: 'weakWeekday', severity: 'warning', params: { weekday: worst.weekday, rate, overallRate } });
      }
    }

    // longTask — duration ≥ 90 그룹이 < 90 그룹보다 20%p 이상 낮음
    const longTally = tally(tasks.filter((task) => task.durationMin >= LONG_TASK_MINUTES));
    const shortTally = tally(tasks.filter((task) => task.durationMin < LONG_TASK_MINUTES));
    if (longTally.planned >= MIN_GROUP_SAMPLE && shortTally.planned >= MIN_GROUP_SAMPLE) {
      const longRate = longTally.done / longTally.planned;
      const shortRate = shortTally.done / shortTally.planned;
      if (isWeakerBy(longRate, shortRate)) {
        insights.push({ kind: 'longTask', severity: 'warning', params: { minutes: LONG_TASK_MINUTES, longRate, shortRate } });
      }
    }

    // stalledProject — planned ≥ 5 && 완료율 < 40%인 프로젝트 중 가장 낮은 1개 (이름을 아는 프로젝트만)
    const stalled = byProject
      .filter(hasEnoughSample)
      .filter(isNamedProject)
      .filter((row) => row.completionRate < STALLED_RATE);
    if (stalled.length > 0) {
      const worst = minBy(stalled, (row) => row.completionRate);
      insights.push({
        kind: 'stalledProject',
        severity: 'warning',
        params: { projectId: worst.projectId, name: worst.name, rate: worst.completionRate },
      });
    }

    const delta = summary.completionRateDelta;
    if (delta !== null && delta >= TREND_POINTS) {
      insights.push({ kind: 'improving', severity: 'positive', params: { delta } });
    }
    if (delta !== null && delta <= -TREND_POINTS) {
      insights.push({ kind: 'declining', severity: 'warning', params: { delta } });
    }
  }

  insights.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind),
  );

  return {
    period: { from: windows.current.from, to: windows.current.to, days },
    insufficient,
    summary,
    daily,
    byWeekday,
    byTimeBucket,
    byProject,
    insights: insights.slice(0, MAX_INSIGHTS),
    overdue: { count: overdueCount, tasks: input.overdue.slice(0, OVERDUE_LIMIT) },
  };
}

function groupBy<K, T>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/** 최솟값 원소 — 동률이면 앞의 것 (배열은 비어 있지 않아야 한다) */
function minBy<T>(items: readonly T[], key: (item: T) => number): T {
  return items.reduce((best, item) => (key(item) < key(best) ? item : best));
}

/** 최댓값 원소 — 동률이면 앞의 것 (배열은 비어 있지 않아야 한다) */
function maxBy<T>(items: readonly T[], key: (item: T) => number): T {
  return items.reduce((best, item) => (key(item) > key(best) ? item : best));
}
