import * as stylex from '@stylexjs/stylex';
import { useLiveSuspenseQuery } from '@tanstack/react-db';
import { useNavigate } from '@tanstack/react-router';
import { useAtom } from '@tanstack/react-store';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTaskAction, useTaskInsights, useTaskServerQueries } from '@/entities/task/context';
import { styles } from '@/features/insights/insights-screen.styles';
import { useInsightsScreenStore } from '@/features/insights/insights-screen-store';
import { InsightsView } from '@/features/insights/insights-view';
import { useT } from '@/shared/i18n';
import { toIsoDate } from '@/shared/time';
import { Surface, Text } from '@/shared/ui';

/** 행 액션 실패 알림을 보여주는 시간. SyncErrorNotice는 복구될 때까지 유지되지만, 행 액션 실패는 토스트처럼 잠시만 보여 준다. */
export const ACTION_ERROR_NOTICE_MS = 4000;

type IdSet = ReadonlySet<string>;
const withId = (ids: IdSet, id: string): IdSet => new Set(ids).add(id);
const withoutId = (ids: IdSet, id: string): IdSet => {
  const next = new Set(ids);
  next.delete(id);
  return next;
};

type InsightsScreenProps = {
  /** 기준 시각(epoch ms). SSR과 하이드레이션이 같은 날짜를 쓰도록 라우트 loader에서 내려온다. */
  now: number;
};

/**
 * 인사이트 컨테이너 — 서버 집계 Query·기간 Store·업무 액션을 순수 표현 `InsightsView`의 props로 옮긴다.
 * 뷰포트와 하단 탭바는 `routes/_app/_tabs` 레이아웃이 소유한다.
 */
export function InsightsScreen({ now }: InsightsScreenProps) {
  const navigate = useNavigate();
  const t = useT();
  const taskQueries = useTaskServerQueries();
  // 프로젝트 원본을 구독해 두면 SSE·델타 동기화가 켜진다. 다른 기기의 변경이 인사이트를 다시 불러오게 하는 경로다.
  useLiveSuspenseQuery(taskQueries.projectView());

  const today = useMemo(() => toIsoDate(new Date(now)), [now]);
  const { periodAtom } = useInsightsScreenStore();
  const [period, setPeriod] = useAtom(periodAtom);
  const insights = useTaskInsights({ today, days: period });
  const data = insights.data;

  const moveTaskToDate = useTaskAction('moveTaskToDate');
  const setTaskStatus = useTaskAction('setTaskStatus');
  // 알림은 mutation.isError에 묶지 않는다 — 다른 행의 성공이 이전 실패 상태를 지워 주지 않기 때문이다.
  const [actionFailed, setActionFailed] = useState(false);
  const dismissError = () => {
    setActionFailed(false);
    moveTaskToDate.reset();
    setTaskStatus.reset();
  };
  const dismissErrorRef = useRef(dismissError);
  dismissErrorRef.current = dismissError;
  // 실행 중인 행. mutation은 마지막 실행만 기억하므로 여러 행의 진행 상태는 여기서 모은다.
  const [running, setRunning] = useState<IdSet>(new Set());
  // 서버에는 반영됐지만 집계 재조회가 끝나기 전의 행 — 같은 행을 다시 누르지 못하게 한다.
  const [settling, setSettling] = useState<IdSet>(new Set());

  useEffect(() => {
    if (!insights.isFetching && settling.size > 0) setSettling(new Set());
  }, [insights.isFetching, settling]);

  useEffect(() => {
    if (!actionFailed) return;
    const timer = setTimeout(() => dismissErrorRef.current(), ACTION_ERROR_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [actionFailed]);

  const act = useCallback(async (taskId: string, run: () => Promise<unknown>) => {
    // 새 액션이 시작되면 이전 실패 알림을 바로 내리고 mutation.isError도 지운다.
    dismissErrorRef.current();
    setRunning((ids) => withId(ids, taskId));
    try {
      await run();
      setSettling((ids) => withId(ids, taskId));
    } catch {
      // 행은 그대로 두어 다시 시도할 수 있다. 알림은 몇 초 뒤 자동으로 내린다.
      setActionFailed(true);
    } finally {
      setRunning((ids) => withoutId(ids, taskId));
    }
  }, []);

  // 밀린 일은 보통 화면 범위 밖이라 로컬 컬렉션에 없다 — 서버가 준 행을 액션에 같이 넘겨 낙관적 변경이 걸리게 한다.
  const overdueTask = (taskId: string) => data?.overdue.tasks.find((task) => task.id === taskId);
  const pendingTaskIds = useMemo<IdSet>(() => {
    if (running.size === 0 && settling.size === 0) return running;
    const present = new Set(data?.overdue.tasks.map((task) => task.id));
    const stillListed = [...settling].filter((id) => present.has(id));
    return new Set([...running, ...stillListed]);
  }, [running, settling, data]);

  return (
    <>
      <InsightsView
        status={insights.status}
        data={data}
        period={period}
        onPeriodChange={setPeriod}
        onRetry={() => void insights.refetch()}
        onMoveToToday={(taskId) =>
          void act(taskId, () => moveTaskToDate.mutateAsync({ taskId, date: today, task: overdueTask(taskId) }))
        }
        onComplete={(taskId) =>
          void act(taskId, () => setTaskStatus.mutateAsync({ taskId, status: 'done', task: overdueTask(taskId) }))
        }
        pendingTaskIds={pendingTaskIds}
        onOpenTask={(taskId) => void navigate({ to: '/tasks/$taskId', params: { taskId } })}
        onOpenProject={(projectId) => void navigate({ to: '/projects/$projectId', params: { projectId } })}
      />
      {actionFailed ? (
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
