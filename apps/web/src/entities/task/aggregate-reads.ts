import { hashKey, type Query, type QueryClient, type QueryFilters, type QueryKey } from '@tanstack/react-query';

interface Reading {
  queryHash: string;
  signal: AbortSignal;
  outdated: boolean;
}

export function createAggregateReads(client: QueryClient, rootKey: QueryKey) {
  const readings = new Set<Reading>();
  const isReading = ({ queryHash }: Query) =>
    [...readings].some((reading) => reading.queryHash === queryHash && !reading.signal.aborted);

  function readAgain(filters: QueryFilters) {
    void client.cancelQueries(filters, { revert: false, silent: true });
    void client.invalidateQueries(filters).catch(() => {});
  }

  return {
    async read<T>(queryKey: QueryKey, signal: AbortSignal, request: () => Promise<T>): Promise<T> {
      const reading: Reading = { queryHash: hashKey(queryKey), signal, outdated: false };
      readings.add(reading);
      try {
        const result = await request();
        signal.throwIfAborted();
        return result;
      } finally {
        readings.delete(reading);
        if (reading.outdated && !signal.aborted) readAgain({ queryKey, exact: true });
      }
    },
    invalidate(): void {
      for (const reading of readings) reading.outdated = true;
      readAgain({ queryKey: rootKey, predicate: (query) => !isReading(query) });
    },
  };
}
