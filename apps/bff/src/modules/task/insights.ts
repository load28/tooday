import type { InsightPeriod, Project, Task, TaskInsightsResponse, TimeBucket } from '@tooday/shared';
import { TIME_BUCKETS } from '@tooday/shared';
import { diagnose } from '#bff/modules/task/diagnosis';
import { pointsBetween, rateOf, tally } from '#bff/modules/task/tally';

/** 지표 창 내 태스크가 이보다 적으면 표본 부족 — overdue만 평가한다 */
const INSUFFICIENT_SAMPLE = 10;
/** 직전 기간 표본이 이보다 적으면 completionRateDelta = null */
const MIN_PREV_SAMPLE = 5;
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

export interface AnalyzeTaskPatternsInput {
  /** 직전 기간과 지표 창의 태스크 — 날짜로 두 기간에 나누고, 두 기간 밖 날짜는 집계하지 않는다 */
  tasks: readonly Task[];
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
type Counts = Pick<Summary, 'plannedCount' | 'doneCount' | 'completionRate'>;
type DailyRow = TaskInsightsResponse['daily'][number];
type WeekdayRow = TaskInsightsResponse['byWeekday'][number];
type BucketRow = TaskInsightsResponse['byTimeBucket'][number];
type ProjectRow = TaskInsightsResponse['byProject'][number];

/** 기간 내 태스크로 패턴을 집계하고 룰 기반 진단을 만든다 — 순수 함수 (스펙 3·4절) */
export function analyzeTaskPatterns(input: AnalyzeTaskPatternsInput): TaskInsightsResponse {
  const { today, days, projects, overdueCount } = input;
  const { current, previous } = insightWindows(today, days);
  const tasks = input.tasks.filter(isWithin(current));
  const previousTasks = input.tasks.filter(isWithin(previous));

  const summary = summarize(tasks, previousTasks);
  const daily = countByDay(tasks, current.from, days);
  const byWeekday = countByWeekday(tasks);
  const byTimeBucket = countByTimeBucket(tasks);
  const byProject = countByProject(tasks, projects);

  const { completionRate: overallRate, completionRateDelta } = summary;
  const insufficient = summary.plannedCount < INSUFFICIENT_SAMPLE;
  const patterns =
    insufficient || overallRate === null
      ? null
      : { tasks, overallRate, completionRateDelta, daily, byWeekday, byTimeBucket, byProject };

  return {
    period: { from: current.from, to: current.to, days },
    insufficient,
    summary,
    daily,
    byWeekday,
    byTimeBucket,
    byProject,
    insights: diagnose({ overdueCount, patterns }),
    overdue: { count: overdueCount, tasks: input.overdue.slice(0, OVERDUE_LIMIT) },
  };
}

function isWithin({ from, to }: InsightWindows['current']): (task: Task) => boolean {
  return ({ date }) => date >= from && date <= to;
}

function summarize(tasks: readonly Task[], previousTasks: readonly Task[]): Summary {
  const counts = countsOf(tasks);
  return {
    ...counts,
    plannedMinutes: minutesOf(tasks),
    doneMinutes: minutesOf(tasks.filter(({ status }) => status === 'done')),
    completionRateDelta: rateDelta(counts, countsOf(previousTasks)),
  };
}

function rateDelta(current: Counts, previous: Counts): number | null {
  if (previous.plannedCount < MIN_PREV_SAMPLE || current.completionRate === null || previous.completionRate === null) return null;
  return pointsBetween(current.completionRate, previous.completionRate);
}

function countByDay(tasks: readonly Task[], from: string, days: InsightPeriod): DailyRow[] {
  const tasksByDate = groupBy(tasks, ({ date }) => date);
  return Array.from({ length: days }, (_, offset) => {
    const date = addDays(from, offset);
    const dayTasks = tasksByDate.get(date) ?? [];
    const { plannedCount, doneCount } = countsOf(dayTasks);
    return { date, plannedCount, doneCount, plannedMinutes: minutesOf(dayTasks) };
  });
}

function countByWeekday(tasks: readonly Task[]): WeekdayRow[] {
  const tasksByWeekday = groupBy(tasks, ({ date }) => weekdayOf(date));
  return Array.from({ length: 7 }, (_, weekday) => ({ weekday, ...countsOf(tasksByWeekday.get(weekday) ?? []) }));
}

function countByTimeBucket(tasks: readonly Task[]): BucketRow[] {
  const tasksByBucket = groupBy(tasks, ({ startAt }) => timeBucketOf(startAt));
  return TIME_BUCKETS.map((bucket) => ({ bucket, ...countsOf(tasksByBucket.get(bucket) ?? []) }));
}

function countByProject(tasks: readonly Task[], projects: readonly Project[]): ProjectRow[] {
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const rows = [...groupBy(tasks, ({ projectId }) => projectId)].map(([projectId, projectTasks]) => {
    const project = projectId === null ? undefined : projectById.get(projectId);
    return { projectId, name: project?.name ?? null, color: project?.color ?? null, ...countsOf(projectTasks) };
  });
  // plannedCount desc, 동률이면 프로젝트 없음은 뒤로, 나머지는 이름·id 순 (결정적 순서)
  return rows.sort(
    (a, b) =>
      b.plannedCount - a.plannedCount ||
      Number(a.projectId === null) - Number(b.projectId === null) ||
      (a.name ?? '').localeCompare(b.name ?? '') ||
      (a.projectId ?? '').localeCompare(b.projectId ?? ''),
  );
}

function countsOf(tasks: readonly Task[]): Counts {
  const counts = tally(tasks);
  return { plannedCount: counts.planned, doneCount: counts.done, completionRate: rateOf(counts) };
}

function minutesOf(tasks: readonly Task[]): number {
  return tasks.reduce((sum, { durationMin }) => sum + durationMin, 0);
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
