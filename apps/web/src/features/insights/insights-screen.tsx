import * as stylex from '@stylexjs/stylex';
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import { useNavigate } from '@tanstack/react-router';
import { useAtom } from '@tanstack/react-store';
import { useEffect } from 'react';
import { useOutdatedTaskIds, useTaskAction, useTaskInsights, useTaskServerQueries } from '@/entities/task/context';
import { useTaskRowActions } from '@/entities/task/row-actions';
import { styles } from '@/features/insights/insights-screen.styles';
import { useInsightsScreenStore } from '@/features/insights/insights-screen-store';
import { InsightsView } from '@/features/insights/insights-view';
import { useT } from '@/shared/i18n';
import { readToday } from '@/shared/today';
import { Surface, Text } from '@/shared/ui';

/** 행 액션 실패 알림을 보여주는 시간. SyncErrorNotice는 복구될 때까지 유지되지만, 행 액션 실패는 토스트처럼 잠시만 보여 준다. */
export const ACTION_ERROR_NOTICE_MS = 4000;

type InsightsScreenProps = {
  /** 사용자의 오늘('YYYY-MM-DD'). 라우트에서 내려온다. */
  today: string;
};

/**
 * 인사이트 컨테이너 — 서버 집계 Query·기간 Store·업무 액션을 순수 표현 `InsightsView`의 props로 옮긴다.
 * 뷰포트와 하단 탭바는 `routes/_app/_tabs` 레이아웃이 소유한다.
 */
export function InsightsScreen({ today }: InsightsScreenProps) {
  const navigate = useNavigate();
  const t = useT();
  const taskQueries = useTaskServerQueries();
  // 프로젝트 원본을 구독해 두면 SSE·델타 동기화가 켜진다. 다른 기기의 변경이 인사이트를 다시 불러오게 하는 경로다.
  useLiveSuspenseQuery(taskQueries.projectView());

  const { periodAtom } = useInsightsScreenStore();
  const [period, setPeriod] = useAtom(periodAtom);
  const insights = useTaskInsights({ today, days: period });
  const data = insights.data;

  const moveTaskToDate = useTaskAction('moveTaskToDate');
  const setTaskStatus = useTaskAction('setTaskStatus');
  const { run, runningTaskIds, hasFailed, dismissFailure } = useTaskRowActions();

  useEffect(() => {
    if (!hasFailed) return;
    const timer = setTimeout(dismissFailure, ACTION_ERROR_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [hasFailed, dismissFailure]);

  // 밀린 일은 보통 화면 범위 밖이라 로컬 컬렉션에 없다 — 서버가 준 행을 액션에 같이 넘겨 낙관적 변경이 걸리게 한다.
  const overdueTask = (taskId: string) => data?.overdue.tasks.find((task) => task.id === taskId);
  const outdatedTaskIds = useOutdatedTaskIds(data?.overdue.tasks ?? []);
  const pendingTaskIds = new Set([...runningTaskIds, ...outdatedTaskIds]);

  return (
    <>
      <InsightsView
        status={insights.status}
        data={data}
        period={period}
        onPeriodChange={setPeriod}
        onRetry={() => void insights.refetch()}
        onMoveToToday={(taskId) =>
          void run(taskId, () => moveTaskToDate.mutateAsync({ taskId, date: readToday(), task: overdueTask(taskId) }))
        }
        onComplete={(taskId) =>
          void run(taskId, () => setTaskStatus.mutateAsync({ taskId, status: 'done', task: overdueTask(taskId) }))
        }
        pendingTaskIds={pendingTaskIds}
        onOpenTask={(taskId) => void navigate({ to: '/tasks/$taskId', params: { taskId } })}
        onOpenProject={(projectId) => void navigate({ to: '/projects/$projectId', params: { projectId } })}
      />
      {hasFailed ? (
        <div {...stylex.props(styles.notice)}>
          <Surface tone="dangerSoft" radius="lg" padding="sm" elevation="md" role="alert">
            <Text variant="bodySm" tone="danger" align="center">
              {t.common.error.unexpected}
            </Text>
          </Surface>
        </div>
      ) : null}
    </>
  );
}
