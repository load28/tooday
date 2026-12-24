import { queryCollectionOptions } from '@tanstack/query-db-collection';
import { collectionOptions, DbClient, liveQueryCollectionOptions } from '@tanstack/react-db';
import type { QueryClient } from '@tanstack/react-query';
import { type SessionQuery, sessionRowSchema } from '@/entities/auth/session-query';

export function createSessionView(queryClient: QueryClient, query: SessionQuery) {
  const db = new DbClient();
  const session = db.collection(
    collectionOptions(
      queryCollectionOptions({
        ...query,
        id: 'auth-session',
        queryClient,
        schema: sessionRowSchema,
        getKey: (row) => row.id,
      }),
    ),
  );
  return {
    rows: () =>
      db.collection(
        collectionOptions('auth-session-view', () =>
          liveQueryCollectionOptions({
            id: 'auth-session-view',
            query: (q) => q.from({ session }),
            gcTime: query.gcTime,
          }),
        ),
      ),
    dispose: () => db.cleanup(),
  };
}
export type SessionView = ReturnType<typeof createSessionView>;
