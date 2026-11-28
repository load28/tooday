import * as stylex from '@stylexjs/stylex';
import type { TaskInsightsResponse } from '@tooday/shared';
import type { ReactNode } from 'react';
import { styles } from '@/features/insights/evidence-charts.styles';
import { isTimeBucket, timeBucketLabel, toPercent, weekdayKey } from '@/features/insights/insight-text';
import { styles as pageStyles } from '@/features/insights/insights-view.styles';
import { type Messages, useLocale, useT } from '@/shared/i18n';
import { formatDateLabel, parseIsoDate } from '@/shared/time';
import { Card, Dot, ProgressBar, Text } from '@/shared/ui';

const PROJECT_LIMIT = 5;

type EvidenceChartsProps = {
  data: TaskInsightsResponse;
};

/** 근거 차트 4종 — 일별 완료 막대, 시간대별·요일별 완료율, 프로젝트별 완료율. CSS 막대만 쓴다. */
export function EvidenceCharts({ data }: EvidenceChartsProps) {
  const t = useT();
  return (
    <section {...stylex.props(pageStyles.section)}>
      <Text as="h2" variant="subtitle">
        {t.insights.charts.title}
      </Text>
      <div {...stylex.props(styles.group)}>
        <DailyChart data={data} />
        <TimeBucketChart data={data} />
        <WeekdayChart data={data} />
        <ProjectChart data={data} />
      </div>
    </section>
  );
}

function ChartCard({ title, trailing, children }: { title: string; trailing?: ReactNode; children: ReactNode }) {
  return (
    <Card as="section" padding="md" radius="2xl">
      <div {...stylex.props(styles.cardBody)}>
        <div {...stylex.props(styles.header)}>
          <Text as="h3" variant="bodyStrong">
            {title}
          </Text>
          {trailing}
        </div>
        {children}
      </div>
    </Card>
  );
}

/** ① 일별 — 바깥 막대 = 그날 계획 수, 안쪽 채움 = 완료 수. 폭은 flex로 N등분해 28개도 360px에 들어간다. */
function DailyChart({ data }: EvidenceChartsProps) {
  const t = useT();
  const locale = useLocale();
  const daily = data.daily ?? [];
  const { period } = data;
  const maxPlanned = daily.length === 0 ? 1 : Math.max(1, ...daily.map((day) => day.plannedCount));
  const label = (date: string) => formatDateLabel(locale, parseIsoDate(date), 'short');

  return (
    <ChartCard
      title={t.insights.charts.daily.title}
      trailing={
        <div {...stylex.props(styles.legend)}>
          <span {...stylex.props(styles.legendItem)}>
            <Dot size="lg" tone="neutral" />
            <Text variant="caption" tone="tertiary">
              {t.insights.charts.daily.planned}
            </Text>
          </span>
          <span {...stylex.props(styles.legendItem)}>
            <Dot size="lg" tone="primary" />
            <Text variant="caption" tone="tertiary">
              {t.insights.charts.daily.done}
            </Text>
          </span>
        </div>
      }
    >
      <figure aria-label={t.insights.charts.daily.title} {...stylex.props(styles.daily)}>
        {daily.map((day) => (
          <div
            key={day.date}
            role="img"
            aria-label={t.insights.charts.daily.barLabel({
              date: label(day.date),
              planned: day.plannedCount,
              done: day.doneCount,
            })}
            {...stylex.props(styles.dailyCol)}
          >
            {day.plannedCount === 0 ? (
              <div {...stylex.props(styles.dailyBarEmpty)} />
            ) : (
              <div {...stylex.props(styles.dailyBar(day.plannedCount / maxPlanned))}>
                <div {...stylex.props(styles.dailyFill(day.doneCount / day.plannedCount))} />
              </div>
            )}
          </div>
        ))}
      </figure>
      <div aria-hidden {...stylex.props(styles.axis)}>
        <Text variant="caption" tone="tertiary">
          {label(period.from)}
        </Text>
        <Text variant="caption" tone="tertiary">
          {label(period.to)}
        </Text>
      </div>
    </ChartCard>
  );
}

type RateRow = {
  key: string;
  label: string;
  rate: number | null;
  doneCount: number;
  plannedCount: number;
  /** 진단이 짚은 약점 — 막대를 강조색으로 */
  weak: boolean;
};

function RateBars({ title, rows }: { title: string; rows: RateRow[] }) {
  const t = useT();
  return (
    <ChartCard title={title}>
      <div {...stylex.props(styles.rateList)}>
        {rows.map((row) => (
          <div key={row.key} role="img" aria-label={rateLabel(t, row)} {...stylex.props(styles.rateRow)}>
            <Text variant="bodySm" tone={row.weak ? 'danger' : 'secondary'} truncate>
              {row.label}
            </Text>
            <ProgressBar value={row.rate ?? 0} tone={row.weak ? 'danger' : 'primary'} />
            <Text variant="numeric" tone={row.rate === null ? 'tertiary' : row.weak ? 'danger' : 'default'} align="end">
              {row.rate === null ? t.insights.charts.rateEmpty : t.insights.charts.rate({ rate: toPercent(row.rate) })}
            </Text>
          </div>
        ))}
      </div>
    </ChartCard>
  );
}

function rateLabel(t: Messages, row: { label: string; rate: number | null; doneCount: number; plannedCount: number }): string {
  if (row.rate === null) return t.insights.charts.barLabelEmpty({ label: row.label });
  return t.insights.charts.barLabel({
    label: row.label,
    rate: toPercent(row.rate),
    done: row.doneCount,
    planned: row.plannedCount,
  });
}

/** ② 시간대별 */
function TimeBucketChart({ data }: EvidenceChartsProps) {
  const t = useT();
  const weakBucket = (data.insights ?? []).find((insight) => insight.kind === 'weakTime')?.params.bucket;
  const rows = (data.byTimeBucket ?? []).map((row) => ({
    key: row.bucket,
    label: timeBucketLabel(t, row.bucket),
    rate: row.completionRate,
    doneCount: row.doneCount,
    plannedCount: row.plannedCount,
    weak: isTimeBucket(weakBucket) && weakBucket === row.bucket,
  }));
  return <RateBars title={t.insights.charts.timeBucket.title} rows={rows} />;
}

/** ③ 요일별 */
function WeekdayChart({ data }: EvidenceChartsProps) {
  const t = useT();
  const weakParam = (data.insights ?? []).find((insight) => insight.kind === 'weakWeekday')?.params.weekday;
  const weakWeekday = weakParam === undefined ? null : Number(weakParam);
  const rows = (data.byWeekday ?? []).map((row) => ({
    key: String(row.weekday),
    label: t.insights.weekday.short[weekdayKey(row.weekday)],
    rate: row.completionRate,
    doneCount: row.doneCount,
    plannedCount: row.plannedCount,
    weak: weakWeekday === row.weekday,
  }));
  return <RateBars title={t.insights.charts.weekday.title} rows={rows} />;
}

/** ④ 프로젝트별 — 계획 수 상위 5개 */
function ProjectChart({ data }: EvidenceChartsProps) {
  const t = useT();
  const rows = (data.byProject ?? []).slice(0, PROJECT_LIMIT);
  if (rows.length === 0) return null;
  return (
    <ChartCard title={t.insights.charts.project.title}>
      <div {...stylex.props(styles.rateList)}>
        {rows.map((row) => {
          const name = row.name ?? t.common.noProject;
          const rate = row.completionRate;
          return (
            <div
              key={row.projectId ?? 'none'}
              role="img"
              aria-label={rateLabel(t, { label: name, rate, doneCount: row.doneCount, plannedCount: row.plannedCount })}
              {...stylex.props(styles.projectRow)}
            >
              <div {...stylex.props(styles.projectHead)}>
                <Dot size="lg" tone={row.color ?? 'gray'} />
                <Text variant="bodySm" truncate sx={styles.projectName}>
                  {name}
                </Text>
                <Text variant="numeric" sx={styles.projectValue}>
                  {rate === null ? t.insights.charts.rateEmpty : t.insights.charts.rate({ rate: toPercent(rate) })}
                </Text>
                <Text variant="caption" tone="tertiary" sx={styles.projectValue}>
                  {t.insights.charts.counts({ done: row.doneCount, planned: row.plannedCount })}
                </Text>
              </div>
              <ProgressBar value={rate ?? 0} tone={row.color ?? 'gray'} />
            </div>
          );
        })}
      </div>
    </ChartCard>
  );
}
