import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { RETRY_BACKOFF } from '@/entities/task/change-feed';
import { fullJitterDelayMs } from '@/shared/backoff';

export function retryRefetch(client: QueryClient, queryKey: QueryKey) {
  return {
    retry: () => client.getQueryData(queryKey) !== undefined,
    retryDelay: (failures: number) => fullJitterDelayMs(failures, RETRY_BACKOFF),
  };
}
