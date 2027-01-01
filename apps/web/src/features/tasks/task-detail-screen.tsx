import * as stylex from '@stylexjs/stylex';
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { useAtom } from '@tanstack/react-store';
import { type Project, TASK_TITLE_MAX_LENGTH, type Task, type TaskStatus } from '@tooday/shared';
import { ChevronLeft, Trash2 } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { useTaskAction, useTaskServerQueries } from '@/entities/task/context';
import { STATUS_CHIP_TONE, STATUS_DOT_TONE, STATUS_ORDER } from '@/entities/task/status';
import { useTaskDetailSheetStore } from '@/features/tasks/detail-sheet-store';
import { useStayedHere } from '@/features/tasks/stayed-here';
import { styles } from '@/features/tasks/task-detail-screen.styles';
import {
  MetaList,
  MetaRow,
  OptionSheet,
  ProjectSheet,
  ProjectValue,
  ScheduleSheet,
  ScheduleValue,
} from '@/features/tasks/task-fields';
import { useLocale, useT } from '@/shared/i18n';
import { formatDateLabel, parseIsoDate } from '@/shared/time';
import { AppBar, BaseButton, Button, Chip, Dot, Input, Screen, Stack, Text } from '@/shared/ui';

type TaskDetailScreenProps = {
  taskId: string;
};

export function TaskDetailScreen({ taskId }: TaskDetailScreenProps) {
  const taskQueries = useTaskServerQueries();
  const navigate = useNavigate();
  const stayedHere = useStayedHere();
  const t = useT();
  const deleteTask = useTaskAction('deleteTask');
  const [deleting, setDeleting] = useState<Task>();
  const { data: tasks } = useLiveSuspenseQuery(taskQueries.taskView({ kind: 'task', id: taskId }));
  const { data: projects } = useLiveSuspenseQuery(taskQueries.projectView());
  const isDeleting = deleteTask.isPending || deleteTask.isSuccess;
  const task = tasks[0] ?? (isDeleting ? deleting : undefined);
  if (!task)
    return (
      <Screen>
        <Text>{t.taskDetail.notFound}</Text>
      </Screen>
    );
  const onDelete = () => {
    const goToTodayUnlessLeft = async () => {
      if (await stayedHere()) await navigate({ to: '/today', replace: true });
    };
    setDeleting(task);
    deleteTask.mutate({ taskId }, { onSuccess: goToTodayUnlessLeft });
  };
  return (
    <TaskEditor
      key={task.id}
      task={task}
      projects={projects}
      isDeleting={isDeleting}
      deleteFailed={deleteTask.isError}
      onDelete={onDelete}
    />
  );
}

type TaskEditorProps = {
  task: Task;
  projects: Project[];
  isDeleting: boolean;
  deleteFailed: boolean;
  onDelete: () => void;
};

function TaskEditor({ task, projects, isDeleting, deleteFailed, onDelete }: TaskEditorProps) {
  const taskId = task.id;
  const router = useRouter();
  const t = useT();
  const locale = useLocale();
  // null은 미편집 상태다. 원격 제목은 미편집 상태에서만 즉시 표시한다.
  const [titleDraft, setTitleDraft] = useState<{ text: string; startedFrom: string } | null>(null);
  const { openDetailSheetAtom } = useTaskDetailSheetStore();
  const [activeSheet, setTaskDetailSheet] = useAtom(openDetailSheetAtom);

  const project = useMemo(
    () => (task.projectId !== null ? (projects.find((candidate) => candidate.id === task.projectId) ?? null) : null),
    [projects, task.projectId],
  );

  const dateLabel = useMemo(() => formatDateLabel(locale, parseIsoDate(task.date), 'short'), [locale, task.date]);

  const renameTask = useTaskAction('renameTask');
  const setTaskStatus = useTaskAction('setTaskStatus');
  const moveTaskToProject = useTaskAction('moveTaskToProject');
  const rescheduleTask = useTaskAction('rescheduleTask');
  const failed = deleteFailed || [renameTask, setTaskStatus, moveTaskToProject, rescheduleTask].some((action) => action.isError);

  const commitTitle = () => {
    if (titleDraft === null) return;
    const { startedFrom } = titleDraft;
    const title = titleDraft.text.trim();
    const isSaving = renameTask.isPending;
    const isEdited = title !== '' && title !== task.title && (isSaving || title !== startedFrom);
    const isBeingSaved = isSaving && title === task.title;
    setTitleDraft(isEdited || isBeingSaved ? { text: title, startedFrom } : null);
    if (!isEdited) return;
    renameTask
      .mutateAsync({ taskId, title }, { onSuccess: () => setTitleDraft((current) => (current?.text === title ? null : current)) })
      .then(
        () => setTitleDraft((current) => current && { ...current, startedFrom: title }),
        () => {},
      );
  };
  const commitOnLeaving = useEffectEvent(() => {
    commitTitle();
    renameTask.reset();
  });
  useEffect(() => () => commitOnLeaving(), []);

  return (
    <Screen
      topBar={
        <AppBar>
          <AppBar.Leading>
            <Button size="icon" shape="square" aria-label={t.common.back} onClick={() => router.history.back()}>
              <ChevronLeft size={22} />
            </Button>
          </AppBar.Leading>
          <AppBar.Title>{t.taskDetail.title}</AppBar.Title>
        </AppBar>
      }
    >
      <div {...stylex.props(styles.page)}>
        <Stack gap="lg">
          <Input
            variant="inline"
            maxLength={TASK_TITLE_MAX_LENGTH}
            value={titleDraft?.text ?? task.title}
            onChange={(event) => {
              const text = event.currentTarget.value;
              setTitleDraft((current) => ({ text, startedFrom: current?.startedFrom ?? task.title }));
            }}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') {
                event.preventDefault();
                setTitleDraft(null);
              }
            }}
            aria-label={t.taskDetail.title}
          />

          <BaseButton sx={styles.statusButton} onClick={() => setTaskDetailSheet('status')}>
            <Chip tone={STATUS_CHIP_TONE[task.status]} size="lg" leading={<Dot size="sm" tone={STATUS_DOT_TONE[task.status]} />}>
              {t.common.status[task.status]}
            </Chip>
          </BaseButton>
        </Stack>

        <MetaList>
          <MetaRow
            label={t.taskDetail.project}
            value={<ProjectValue name={project?.name ?? null} color={project?.color} />}
            onClick={() => setTaskDetailSheet('project')}
          />
          <MetaRow label={t.taskDetail.date} value={<Text variant="bodyStrong">{dateLabel}</Text>} />
          <MetaRow
            label={t.taskDetail.time}
            value={<ScheduleValue startAt={task.startAt} durationMin={task.durationMin} />}
            onClick={() => setTaskDetailSheet('schedule')}
          />
        </MetaList>

        <Stack gap="md">
          <Button tone="dangerSoft" size="lg" fullWidth loading={isDeleting} onClick={onDelete}>
            <Trash2 size={16} />
            {t.taskDetail.delete}
          </Button>
          {failed ? (
            <Text variant="bodySm" tone="danger" align="center">
              {t.common.error.unexpected}
            </Text>
          ) : null}
        </Stack>
      </div>

      <OptionSheet<TaskStatus>
        open={activeSheet === 'status'}
        onClose={() => setTaskDetailSheet(null)}
        title={t.taskDetail.changeStatus}
        options={STATUS_ORDER.map((status) => ({
          key: status,
          label: t.common.status[status],
          leading: <Dot size="sm" tone={STATUS_DOT_TONE[status]} />,
        }))}
        selectedKey={task.status}
        onSelect={(status) => {
          if (status !== task.status) setTaskStatus.mutate({ taskId, status });
          setTaskDetailSheet(null);
        }}
      />

      <ProjectSheet
        open={activeSheet === 'project'}
        onClose={() => setTaskDetailSheet(null)}
        title={t.taskDetail.changeProject}
        projects={projects}
        projectId={task.projectId}
        onSelect={(nextProjectId) => {
          if (nextProjectId !== task.projectId) moveTaskToProject.mutate({ taskId, projectId: nextProjectId });
          setTaskDetailSheet(null);
        }}
      />

      <ScheduleSheet
        open={activeSheet === 'schedule'}
        onClose={() => setTaskDetailSheet(null)}
        startAt={task.startAt}
        durationMin={task.durationMin}
        onApply={(changed) => {
          rescheduleTask.mutate({ taskId, ...changed });
          setTaskDetailSheet(null);
        }}
      />
    </Screen>
  );
}
