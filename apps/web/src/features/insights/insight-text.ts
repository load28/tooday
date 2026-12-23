import type { Insight, TimeBucket } from '@tooday/shared';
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

export type InsightText = {
  title: string;
  /** 권장 행동 — 진단 카드의 2번째 줄 */
  action: string;
  /** 근거 보조 줄(선택) */
  detail?: string;
};

/** 퍼센트포인트(부호 무시) → 정수 */
function toPoints(delta: number): number {
  return Math.round(Math.abs(delta));
}

/**
 * 진단(kind + params) → 화면 문구. 서버는 문자열을 만들지 않으므로 여기서 조립한다.
 * 비율 params(rate/overallRate/…)는 0..1, `delta`는 퍼센트포인트라는 계약 해석을 따른다.
 */
export function describeInsight(t: Messages, { kind, params }: Insight): InsightText {
  const k = t.insights.diagnosis.kind;
  switch (kind) {
    case 'overdue':
      return { title: k.overdue.title({ count: params.count }), action: k.overdue.action };
    case 'overload': {
      const hours = params.thresholdHours;
      return {
        title: k.overload.title({ hours, rate: toPercent(params.overloadRate) }),
        action: k.overload.action({ hours }),
        detail: k.overload.detail({ hours, days: params.days, rate: toPercent(params.normalRate) }),
      };
    }
    case 'weakTime':
      return {
        title: k.weakTime.title({ bucket: timeBucketLabel(t, params.bucket), rate: toPercent(params.rate) }),
        action: k.weakTime.action({ bestBucket: timeBucketLabel(t, params.bestBucket) }),
        detail: k.weakTime.detail({ rate: toPercent(params.overallRate) }),
      };
    case 'weakWeekday':
      return {
        title: k.weakWeekday.title({
          weekday: t.insights.weekday.long[weekdayKey(params.weekday)],
          rate: toPercent(params.rate),
        }),
        action: k.weakWeekday.action,
        detail: k.weakWeekday.detail({ rate: toPercent(params.overallRate) }),
      };
    case 'longTask': {
      const { minutes } = params;
      return {
        title: k.longTask.title({ minutes, rate: toPercent(params.longRate) }),
        action: k.longTask.action,
        detail: k.longTask.detail({ minutes, rate: toPercent(params.shortRate) }),
      };
    }
    case 'stalledProject':
      return {
        title: k.stalledProject.title({ name: params.name, rate: toPercent(params.rate) }),
        action: k.stalledProject.action,
      };
    case 'improving':
      return { title: k.improving.title({ delta: toPoints(params.delta) }), action: k.improving.action };
    case 'declining':
      return { title: k.declining.title({ delta: toPoints(params.delta) }), action: k.declining.action };
  }
}
