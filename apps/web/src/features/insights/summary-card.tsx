import * as stylex from '@stylexjs/stylex';
import type { TaskInsightsResponse } from '@tooday/shared';
import { toPercent } from '@/features/insights/insight-text';
import { summary } from '@/features/insights/insights-view.styles';
import { useT } from '@/shared/i18n';
import { formatDuration } from '@/shared/time';
import { Card, Text } from '@/shared/ui';
import { text } from '@/styles/text.styles';

type SummaryCardProps = {
  data: TaskInsightsResponse;
};

/** 요약 카드 — 완료율 큰 숫자 + 직전 기간 대비 ▲/▼ + 계획·완료·완료 시간 보조줄. */
export function SummaryCard({ data }: SummaryCardProps) {
  const t = useT();
  const { summary: stats, period } = data;
  const rate =
    stats.completionRate === null
      ? t.insights.summary.rateEmpty
      : t.insights.summary.rate({ rate: toPercent(stats.completionRate) });

  return (
    <Card as="section" padding="lg" radius="2xl" aria-label={t.insights.summary.label}>
      <div {...stylex.props(summary.stack)}>
        <div {...stylex.props(summary.top)}>
          <Text variant="label" tone="secondary">
            {t.insights.summary.label}
          </Text>
          <Text variant="caption" tone="tertiary">
            {t.insights.summary.range({ days: period.days })}
          </Text>
        </div>
        <p {...stylex.props(text.display, summary.heroNumber)}>{rate}</p>
        <Delta delta={stats.completionRateDelta} />
        <Text variant="bodySm" tone="tertiary">
          {t.insights.summary.counts({
            planned: stats.plannedCount,
            done: stats.doneCount,
            time: formatDuration(t, stats.doneMinutes),
          })}
        </Text>
      </div>
    </Card>
  );
}

function Delta({ delta }: { delta: number | null }) {
  const t = useT();
  if (delta === null) {
    return (
      <Text variant="bodySm" tone="tertiary">
        {t.insights.summary.deltaNone}
      </Text>
    );
  }
  const rounded = Math.round(Math.abs(delta));
  if (rounded === 0) {
    return (
      <Text variant="bodyStrong" tone="tertiary">
        {t.insights.summary.deltaFlat}
      </Text>
    );
  }
  const up = delta > 0;
  return (
    <Text variant="bodyStrong" tone={up ? 'success' : 'danger'}>
      {up ? t.insights.summary.deltaUp({ delta: rounded }) : t.insights.summary.deltaDown({ delta: rounded })}
    </Text>
  );
}
