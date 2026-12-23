import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { RETRY_BACKOFF } from '@/entities/task/change-feed';
import { fullJitterDelayMs } from '@/shared/backoff';
import { isAccountChanged } from '@/shared/trpc-error';

export function retryRefetch(client: QueryClient, queryKey: QueryKey) {
  return {
    retry: (_failures: number, error: Error) => client.getQueryData(queryKey) !== undefined && !isAccountChanged(error),
    retryDelay: (failures: number) => fullJitterDelayMs(failures, RETRY_BACKOFF),
  };
}
