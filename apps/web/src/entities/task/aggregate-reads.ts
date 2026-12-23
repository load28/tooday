import { hashKey, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';

interface Reading {
  queryHash: string;
  signal: AbortSignal;
  outdated: boolean;
}

export function createAggregateReads(client: QueryClient, rootKey: QueryKey) {
  const readings = new Set<Reading>();
  const isReading = ({ queryHash }: Query) =>
    [...readings].some((reading) => reading.queryHash === queryHash && !reading.signal.aborted);

  return {
    async read<T>(queryKey: QueryKey, signal: AbortSignal, request: () => Promise<T>): Promise<T> {
      const reading: Reading = { queryHash: hashKey(queryKey), signal, outdated: false };
      readings.add(reading);
      try {
        let answer: PromiseSettledResult<T>;
        do {
          reading.outdated = false;
          [answer] = await Promise.allSettled([request()]);
          signal.throwIfAborted();
        } while (reading.outdated);
        if (answer.status === 'rejected') throw answer.reason;
        return answer.value;
      } finally {
        readings.delete(reading);
      }
    },
    invalidate(): void {
      for (const reading of readings) reading.outdated = true;
      const notReading = { queryKey: rootKey, predicate: (query: Query) => !isReading(query) };
      void client.cancelQueries(notReading);
      void client.invalidateQueries(notReading).catch(() => {});
    },
  };
}
