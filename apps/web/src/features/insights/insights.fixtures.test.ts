import { TIME_BUCKETS, taskInsightsResponseSchema } from '@tooday/shared';
import * as v from 'valibot';
import { describe, expect, it } from 'vitest';
import { insightsFixtures } from '@/features/insights/insights.fixtures';

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

describe('insights fixtures', () => {
  it.each(Object.entries(insightsFixtures))(
    '%s는 taskInsightsResponseSchema를 통과하고 daily·요일·시간대 길이가 BFF 응답 모양과 같다',
    (_name, fixture) => {
      const parsed = v.parse(taskInsightsResponseSchema, fixture);
      expect(parsed.daily).toHaveLength(parsed.period.days);
      expect(parsed.daily.map((row) => row.date)).toEqual([...parsed.daily.map((row) => row.date)].sort());
      expect(parsed.daily[0]?.date).toBe(parsed.period.from);
      expect(parsed.daily.at(-1)?.date).toBe(parsed.period.to);
      expect(parsed.byWeekday).toHaveLength(7);
      expect(parsed.byWeekday.map((row) => row.weekday)).toEqual(WEEKDAYS);
      expect(parsed.byTimeBucket).toHaveLength(4);
      expect(parsed.byTimeBucket.map((row) => row.bucket)).toEqual([...TIME_BUCKETS]);
    },
  );
});
