import * as stylex from '@stylexjs/stylex';
import type { Insight, TaskInsightsResponse } from '@tooday/shared';
import { ChevronDown, ChevronRight, CircleCheck } from 'lucide-react';
import { describeInsight } from '@/features/insights/insight-text';
import { diagnosis, styles } from '@/features/insights/insights-view.styles';
import { useT } from '@/shared/i18n';
import { Card, Dot, Stack, Text } from '@/shared/ui';

const SEVERITY_TONE = { critical: 'danger', warning: 'warning', positive: 'success' } as const;

type DiagnosisListProps = {
  data: TaskInsightsResponse;
  /** `overdue` 카드 탭 — View가 밀린 일 섹션으로 스크롤한다 */
  onGoToOverdue(): void;
  onOpenProject(projectId: string): void;
};

/** 진단 카드 목록 — 진단(제목) → 권장 행동(1–2줄)이 한 카드에서 이어진다. */
export function DiagnosisList({ data, onGoToOverdue, onOpenProject }: DiagnosisListProps) {
  const t = useT();
  const insights = data.insights ?? [];
  const { insufficient } = data;

  // 표본이 충분한데 진단이 하나도 없으면 긍정 상태. 표본 부족일 땐 안내가 따로 나온다.
  if (insights.length === 0) {
    if (insufficient) return null;
    return (
      <section {...stylex.props(styles.section)}>
        <Text as="h2" variant="subtitle">
          {t.insights.diagnosis.title}
        </Text>
        <Card padding="lg" radius="2xl" sx={diagnosis.noneCard}>
          <CircleCheck size={28} {...stylex.props(styles.stateIconPositive)} aria-hidden />
          <Stack gap="2xs">
            <Text variant="bodyLgStrong">{t.insights.diagnosis.none.title}</Text>
            <Text variant="bodySm" tone="tertiary">
              {t.insights.diagnosis.none.description}
            </Text>
          </Stack>
        </Card>
      </section>
    );
  }

  return (
    <section {...stylex.props(styles.section)}>
      <Text as="h2" variant="subtitle">
        {t.insights.diagnosis.title}
      </Text>
      <ul {...stylex.props(diagnosis.list)}>
        {insights.map((insight) => (
          <li key={insight.kind}>
            <DiagnosisCard insight={insight} onGoToOverdue={onGoToOverdue} onOpenProject={onOpenProject} />
          </li>
        ))}
      </ul>
    </section>
  );
}

type DiagnosisCardProps = {
  insight: Insight;
  onGoToOverdue(): void;
  onOpenProject(projectId: string): void;
};

function DiagnosisCard({ insight, onGoToOverdue, onOpenProject }: DiagnosisCardProps) {
  const t = useT();
  const { title, action, detail } = describeInsight(t, insight);

  const projectId = insight.kind === 'stalledProject' ? String(insight.params.projectId ?? '') : '';
  const onTap =
    insight.kind === 'overdue'
      ? onGoToOverdue
      : insight.kind === 'stalledProject' && projectId !== ''
        ? () => onOpenProject(projectId)
        : undefined;

  const body = (
    <>
      <Dot size="lg" tone={SEVERITY_TONE[insight.severity]} sx={diagnosis.dot} />
      <div {...stylex.props(diagnosis.body)}>
        <Text variant="bodyLgStrong">{title}</Text>
        <Text variant="body" tone="secondary">
          {action}
        </Text>
        {detail ? (
          <Text variant="caption" tone="tertiary">
            {detail}
          </Text>
        ) : null}
      </div>
    </>
  );

  if (!onTap) {
    return (
      <Card padding="md" radius="2xl" sx={diagnosis.card}>
        {body}
      </Card>
    );
  }
  const Chevron = insight.kind === 'overdue' ? ChevronDown : ChevronRight;
  return (
    <Card interactive padding="md" radius="2xl" sx={diagnosis.card} onClick={onTap}>
      {body}
      <Chevron size={18} aria-hidden {...stylex.props(diagnosis.chevron)} />
    </Card>
  );
}
