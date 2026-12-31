import { type Insight, WEEKDAYS } from '@tooday/shared';
import { expect, it } from 'vitest';
import { describeInsight, type InsightText, weekdayLabel } from '@/features/insights/insight-text';
import { getDictionary } from '@/shared/i18n';

const CASES: { insight: Insight; text: InsightText }[] = [
  {
    insight: { kind: 'overdue', severity: 'critical', params: { count: 6 } },
    text: { title: '지난 일정 6개가 끝나지 않았어요', action: '아래 목록에서 오늘로 옮기거나 완료 처리하세요' },
  },
  {
    insight: {
      kind: 'overload',
      severity: 'warning',
      params: { thresholdHours: 8, overloadRate: 0.31, normalRate: 0.72, days: 3 },
    },
    text: {
      title: '하루 8시간 넘게 잡은 날은 완료율이 31%로 떨어져요',
      action: '하루 계획을 8시간 이하로 줄여보세요',
      detail: '하루 8시간을 넘긴 3일 · 나머지 날 완료율 72%',
    },
  },
  {
    insight: {
      kind: 'weakTime',
      severity: 'warning',
      params: { bucket: 'evening', rate: 0.176, overallRate: 0.62, bestBucket: 'morning' },
    },
    text: {
      title: '저녁 일정 완료율이 18%예요',
      action: '중요한 일은 완료율이 가장 높은 시간대(오전)로 옮겨보세요',
      detail: '전체 완료율 62%',
    },
  },
  {
    insight: { kind: 'weakWeekday', severity: 'warning', params: { weekday: 4, rate: 0, overallRate: 0.5 } },
    text: { title: '금요일 완료율이 0%예요', action: '그날은 일정을 가볍게 잡아보세요', detail: '전체 완료율 50%' },
  },
  {
    insight: { kind: 'longTask', severity: 'warning', params: { minutes: 90, longRate: 0.4, shortRate: 0.6 } },
    text: { title: '90분 이상 일정은 완료율이 40%예요', action: '60분 이하로 쪼개보세요', detail: '90분 미만 일정 완료율 60%' },
  },
  {
    insight: { kind: 'stalledProject', severity: 'warning', params: { projectId: 'p1', name: '영어 공부', rate: 0.32 } },
    text: { title: "'영어 공부' 진행이 멈춰 있어요(32%)", action: '다음 할 일 하나만 오늘에 넣어보세요' },
  },
  {
    insight: { kind: 'improving', severity: 'positive', params: { delta: 10.4 } },
    text: { title: '지난 기간보다 완료율이 10%p 올랐어요', action: '지금 패턴을 유지하세요' },
  },
  {
    insight: { kind: 'declining', severity: 'warning', params: { delta: -12 } },
    text: { title: '지난 기간보다 완료율이 12%p 떨어졌어요', action: '위 진단부터 확인해 보세요' },
  },
];

it.each(CASES)('진단의 문구를 params로 채운다: $insight.kind', ({ insight, text }) => {
  expect(describeInsight(getDictionary('ko'), insight)).toEqual(text);
});

it('계약의 요일 0부터 6까지를 월요일부터 일요일로 부른다', () => {
  const t = getDictionary('ko');
  expect(WEEKDAYS.map((weekday) => weekdayLabel(t, weekday, 'short')).join('')).toBe('월화수목금토일');
  expect(weekdayLabel(t, 6, 'long')).toBe('일요일');
});
