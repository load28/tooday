import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { RETRY_BACKOFF } from '@/entities/task/change-feed';
import { AccountChangedError } from '@/entities/task/ports';
import { fullJitterDelayMs } from '@/shared/backoff';

export function retryRefetch(client: QueryClient, queryKey: QueryKey) {
  return {
    retry: (_failures: number, error: Error) =>
      client.getQueryData(queryKey) !== undefined && !(error instanceof AccountChangedError),
    retryDelay: (failures: number) => fullJitterDelayMs(failures, RETRY_BACKOFF),
  };
}
