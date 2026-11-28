import type { Insight, InsightKind, TimeBucket } from '@tooday/shared';
import type { Messages } from '@/shared/i18n';

/** 0..1 비율 → 정수 퍼센트(반올림, 0..100으로 클램프) */
export function toPercent(ratio: number): number {
  return Math.min(100, Math.max(0, Math.round(ratio * 100)));
}

const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type WeekdayKey = (typeof WEEKDAY_KEYS)[number];

export function weekdayKey(weekday: number): WeekdayKey {
  return WEEKDAY_KEYS[((Math.trunc(weekday) % 7) + 7) % 7] ?? 'mon';
}

export function timeBucketLabel(t: Messages, bucket: TimeBucket): string {
  return t.insights.timeBucket[bucket];
}

const TIME_BUCKET_SET: ReadonlySet<string> = new Set<TimeBucket>(['dawn', 'morning', 'afternoon', 'evening']);

export function isTimeBucket(value: unknown): value is TimeBucket {
  return typeof value === 'string' && TIME_BUCKET_SET.has(value);
}

export type InsightText = {
  title: string;
  /** 권장 행동 — 진단 카드의 2번째 줄 */
  action: string;
  /** 근거 보조 줄(선택) */
  detail?: string;
};

function num(params: Insight['params'], key: string): number {
  const value = params[key];
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function str(params: Insight['params'], key: string): string {
  const value = params[key];
  return value === undefined ? '' : String(value);
}

/** 비율 params(0..1) → 정수 퍼센트 */
function pct(params: Insight['params'], key: string): number {
  return toPercent(num(params, key));
}

/** 퍼센트포인트 params(이미 %p 단위, 부호 무시) → 정수 */
function pp(params: Insight['params'], key: string): number {
  return Math.round(Math.abs(num(params, key)));
}

/**
 * 진단(kind + params) → 화면 문구. 서버는 문자열을 만들지 않으므로 여기서 조립한다.
 * 비율 params(rate/overallRate/…)는 0..1, `delta`는 퍼센트포인트라는 계약 해석을 따른다.
 */
export function describeInsight(t: Messages, insight: Insight): InsightText {
  const { params } = insight;
  const k = t.insights.diagnosis.kind;
  const kind: InsightKind = insight.kind;
  switch (kind) {
    case 'overdue':
      return { title: k.overdue.title({ count: num(params, 'count') }), action: k.overdue.action };
    case 'overload': {
      const hours = num(params, 'thresholdHours');
      return {
        title: k.overload.title({ hours, rate: pct(params, 'overloadRate') }),
        action: k.overload.action({ hours }),
        detail: k.overload.detail({ hours, days: num(params, 'days'), rate: pct(params, 'normalRate') }),
      };
    }
    case 'weakTime': {
      const bucket = params.bucket;
      const best = params.bestBucket;
      return {
        title: k.weakTime.title({
          bucket: isTimeBucket(bucket) ? timeBucketLabel(t, bucket) : str(params, 'bucket'),
          rate: pct(params, 'rate'),
        }),
        action: isTimeBucket(best) ? k.weakTime.action({ bestBucket: timeBucketLabel(t, best) }) : k.weakTime.actionFallback,
        detail: k.weakTime.detail({ rate: pct(params, 'overallRate') }),
      };
    }
    case 'weakWeekday':
      return {
        title: k.weakWeekday.title({
          weekday: t.insights.weekday.long[weekdayKey(num(params, 'weekday'))],
          rate: pct(params, 'rate'),
        }),
        action: k.weakWeekday.action,
        detail: k.weakWeekday.detail({ rate: pct(params, 'overallRate') }),
      };
    case 'longTask': {
      const minutes = num(params, 'minutes');
      return {
        title: k.longTask.title({ minutes, rate: pct(params, 'longRate') }),
        action: k.longTask.action,
        detail: k.longTask.detail({ minutes, rate: pct(params, 'shortRate') }),
      };
    }
    case 'stalledProject':
      return {
        title: k.stalledProject.title({ name: str(params, 'name'), rate: pct(params, 'rate') }),
        action: k.stalledProject.action,
      };
    case 'improving':
      return { title: k.improving.title({ delta: pp(params, 'delta') }), action: k.improving.action };
    case 'declining':
      return { title: k.declining.title({ delta: pp(params, 'delta') }), action: k.declining.action };
  }
}
