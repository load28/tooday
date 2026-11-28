import * as stylex from '@stylexjs/stylex';
import type { Project, ProjectColor, Task, TaskInsightsResponse } from '@tooday/shared';
import { Check } from 'lucide-react';
import { type Ref, useId, useMemo } from 'react';
import { styles as pageStyles } from '@/features/insights/insights-view.styles';
import { styles } from '@/features/insights/overdue-section.styles';
import { useLocale, useT } from '@/shared/i18n';
import { formatDateLabel, parseIsoDate } from '@/shared/time';
import { BaseButton, Button, Card, Chip, Dot, Text } from '@/shared/ui';

type OverdueSectionProps = {
  data: TaskInsightsResponse;
  sectionRef: Ref<HTMLElement>;
  pendingTaskIds: ReadonlySet<string>;
  onMoveToToday(taskId: string): void;
  onComplete(taskId: string): void;
  onOpenTask(taskId: string): void;
};

type ProjectLabel = Pick<Project, 'name' | 'color'> | { name: string | null; color: ProjectColor | null };

/** 밀린 일 — 목록에서 바로 오늘로 옮기거나 완료한다. 최대 20개만 오며 나머지는 '외 N개'. */
export function OverdueSection({ data, sectionRef, pendingTaskIds, onMoveToToday, onComplete, onOpenTask }: OverdueSectionProps) {
  const t = useT();
  const titleId = useId();
  const { overdue, byProject } = data;
  // 응답엔 프로젝트 목록이 없어 지표 창의 byProject에서 이름·색을 찾는다.
  // projectId가 없는데(null) 회색 점, 찾으면 그 색, id는 있는데 창에 없으면 점을 그리지 않는다.
  const projects = useMemo(
    () => new Map<string | null, ProjectLabel>((byProject ?? []).map((p) => [p.projectId, { name: p.name, color: p.color }])),
    [byProject],
  );
  const hiddenCount = Math.max(0, overdue.count - overdue.tasks.length);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      {...stylex.props(pageStyles.section, pageStyles.focusTarget)}
    >
      <header {...stylex.props(pageStyles.sectionHeader)}>
        <Text as="h2" id={titleId} variant="subtitle">
          {t.insights.overdue.title}
        </Text>
        {overdue.count > 0 ? <Chip tone="danger">{t.insights.overdue.count({ count: overdue.count })}</Chip> : null}
      </header>

      {overdue.count === 0 ? (
        <Card padding="lg" radius="2xl" sx={styles.empty}>
          <Text variant="bodyLgStrong" tone="secondary">
            {t.insights.overdue.empty}
          </Text>
        </Card>
      ) : (
        <Card radius="2xl">
          <ul {...stylex.props(styles.list)}>
            {(overdue.tasks ?? []).map((task) => (
              <li key={task.id} {...stylex.props(styles.row)}>
                <OverdueRow
                  task={task}
                  project={task.projectId === null ? { name: t.common.noProject, color: null } : projects.get(task.projectId)}
                  showDot={task.projectId === null || projects.has(task.projectId)}
                  pending={pendingTaskIds.has(task.id)}
                  onMoveToToday={onMoveToToday}
                  onComplete={onComplete}
                  onOpenTask={onOpenTask}
                />
              </li>
            ))}
          </ul>
          {hiddenCount > 0 ? (
            <div {...stylex.props(styles.more)}>
              <Text variant="bodySm" tone="tertiary">
                {t.insights.overdue.more({ count: hiddenCount })}
              </Text>
            </div>
          ) : null}
        </Card>
      )}
    </section>
  );
}

type OverdueRowProps = {
  task: Task;
  project: ProjectLabel | undefined;
  /** projectId가 null이거나 byProject에서 찾았을 때만 점을 그린다 */
  showDot: boolean;
  pending: boolean;
  onMoveToToday(taskId: string): void;
  onComplete(taskId: string): void;
  onOpenTask(taskId: string): void;
};

function OverdueRow({ task, project, showDot, pending, onMoveToToday, onComplete, onOpenTask }: OverdueRowProps) {
  const t = useT();
  const locale = useLocale();
  const dateLabel = formatDateLabel(locale, parseIsoDate(task.date), 'short');
  // 완료 버튼 이름은 '완료로 표시'로 두고, 어떤 업무인지는 행 제목으로 설명한다.
  const titleId = useId();

  return (
    <>
      <BaseButton onClick={() => onOpenTask(task.id)} sx={styles.open}>
        <div {...stylex.props(styles.title)}>
          <Text id={titleId} variant="bodyLgStrong">
            {task.title}
          </Text>
        </div>
        <div {...stylex.props(styles.meta)}>
          {showDot ? (
            <Dot
              size="sm"
              tone={project?.color ?? 'gray'}
              aria-label={task.projectId === null ? t.common.noProject : (project?.name ?? undefined)}
            />
          ) : null}
          <div {...stylex.props(styles.metaCol)}>
            {project?.name ? (
              <Text variant="caption" tone="secondary" truncate>
                {project.name}
              </Text>
            ) : null}
            <Text variant="caption" tone="tertiary" truncate>
              {t.insights.overdue.date({ date: dateLabel })}
            </Text>
          </div>
        </div>
      </BaseButton>
      <Button
        tone="brandSoft"
        size="lg"
        shape="pill"
        disabled={pending}
        aria-label={t.insights.overdue.moveToTodayLabel({ title: task.title })}
        onClick={() => onMoveToToday(task.id)}
      >
        {t.insights.overdue.moveToToday}
      </Button>
      <BaseButton
        disabled={pending}
        data-pending={pending || undefined}
        aria-label={t.insights.overdue.complete}
        aria-describedby={titleId}
        onClick={() => onComplete(task.id)}
        sx={styles.checkHit}
      >
        <span {...stylex.props(styles.checkBox)}>
          <span {...stylex.props(styles.checkIcon)}>
            <Check size={14} strokeWidth={3} aria-hidden />
          </span>
        </span>
      </BaseButton>
    </>
  );
}
