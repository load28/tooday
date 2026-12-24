import { QueryClient, queryOptions } from '@tanstack/react-query';
import type { TaskInsightsRequest, TaskInsightsResponse } from '@tooday/shared';
import { createAggregateReads } from '@/entities/task/aggregate-reads';
import { retryRefetch } from '@/entities/task/aggregate-retry';
import type { TaskTransport } from '@/entities/task/ports';

/**
 * 서버가 계산한 패턴 인사이트다. 부분 로딩된 tasks로 추정하지 않는다.
 * 프로젝트 집계(summaries.ts)와 같은 서버 집계 Query지만, 입력(today, days)마다 결과가 달라
 * 컬렉션 대신 입력별 Query 캐시로 둔다. 화면은 `useTaskInsights` 훅으로만 읽는다.
 * 업무 액션·원격 변경(delta) 반영 시 `invalidate`로 다시 불러온다.
 */
export function createTaskInsights(
  userId: string,
  transport: Pick<TaskTransport, 'insights'>,
  signal: AbortSignal,
  gcTime: number,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime, staleTime: Number.POSITIVE_INFINITY } },
  });
  queryClient.mount();
  const rootKey = ['task-insights', userId] as const;
  const reads = createAggregateReads(queryClient, rootKey);
  /** 입력별 queryKey는 `['task-insights', userId, today, days]` — 같은 입력은 재진입 시 캐시를 먼저 보여 준다. */
  function options({ today, days }: TaskInsightsRequest) {
    const queryKey = [...rootKey, today, days] as const;
    return queryOptions({
      ...retryRefetch(queryClient, queryKey),
      queryKey,
      queryFn: (context): Promise<TaskInsightsResponse> => {
        const combined = AbortSignal.any([signal, context.signal]);
        return reads.read(queryKey, combined, () => transport.insights({ today, days }, combined));
      },
    });
  }
  return {
    client: queryClient,
    options,
    preload: (input: TaskInsightsRequest) => queryClient.fetchQuery(options(input)),
    /** 모든 기간의 인사이트를 오래된 것으로 표시해, 보고 있는 것은 다시 불러온다. 받는 중인 것은 끝난 뒤 한 번만 더 받는다. */
    invalidate() {
      if (!signal.aborted) reads.invalidate();
    },
    clear: () => {
      queryClient.clear();
      queryClient.unmount();
    },
  };
}
