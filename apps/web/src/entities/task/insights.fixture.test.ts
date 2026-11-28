import { TIME_BUCKETS } from '@tooday/shared';
import { describe, expect, it } from 'vitest';
import { EMPTY_INSIGHTS, emptyInsights } from '@/entities/task/insights.fixture';

describe('emptyInsights', () => {
  it('표본이 없어도 창의 모든 날짜·요일·시간대를 채운다 (BFF analyzeTaskPatterns와 같은 모양)', () => {
    const data = emptyInsights({ today: '2026-08-29', days: 28 });
    expect(data.period).toEqual({ from: '2026-08-01', to: '2026-08-28', days: 28 });
    expect(data.daily).toHaveLength(28);
    expect(data.daily[0]).toEqual({ date: '2026-08-01', plannedCount: 0, doneCount: 0, plannedMinutes: 0 });
    expect(data.daily[27]).toEqual({ date: '2026-08-28', plannedCount: 0, doneCount: 0, plannedMinutes: 0 });
    expect(data.byWeekday.map((row) => row.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(data.byWeekday.every((row) => row.plannedCount === 0 && row.doneCount === 0 && row.completionRate === null)).toBe(
      true,
    );
    expect(data.byTimeBucket.map((row) => row.bucket)).toEqual([...TIME_BUCKETS]);
    expect(data.byTimeBucket.every((row) => row.completionRate === null)).toBe(true);
    expect(EMPTY_INSIGHTS).toEqual(data);
  });

  it('7일 기간도 창 길이에 맞춰 daily를 채운다', () => {
    const data = emptyInsights({ today: '2026-09-16', days: 7 });
    expect(data.period).toEqual({ from: '2026-09-09', to: '2026-09-15', days: 7 });
    expect(data.daily.map((row) => row.date)).toEqual([
      '2026-09-09',
      '2026-09-10',
      '2026-09-11',
      '2026-09-12',
      '2026-09-13',
      '2026-09-14',
      '2026-09-15',
    ]);
    expect(data.byWeekday).toHaveLength(7);
    expect(data.byTimeBucket).toHaveLength(4);
  });
});
