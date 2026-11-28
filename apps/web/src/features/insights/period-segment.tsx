import * as stylex from '@stylexjs/stylex';
import { INSIGHT_PERIODS, type InsightPeriod } from '@tooday/shared';
import { segment } from '@/features/insights/insights-view.styles';
import { useT } from '@/shared/i18n';
import { BaseButton, Chip } from '@/shared/ui';

type PeriodSegmentProps = {
  period: InsightPeriod;
  onPeriodChange(period: InsightPeriod): void;
};

/** 분석 기간 토글(7일 | 28일) — Chip 2개. 보이는 Chip은 작아도 버튼 영역은 48px 이상이다. */
export function PeriodSegment({ period, onPeriodChange }: PeriodSegmentProps) {
  const t = useT();
  const labels: Record<InsightPeriod, string> = { 7: t.insights.period.day7, 28: t.insights.period.day28 };
  return (
    <fieldset aria-label={t.insights.period.label} {...stylex.props(segment.group)}>
      {INSIGHT_PERIODS.map((value) => {
        const active = value === period;
        return (
          <BaseButton key={value} aria-pressed={active} onClick={() => onPeriodChange(value)} sx={segment.button}>
            <Chip tone={active ? 'brand' : 'neutral'} size="lg">
              {labels[value]}
            </Chip>
          </BaseButton>
        );
      })}
    </fieldset>
  );
}
