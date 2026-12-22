import type { Kysely, Transaction } from 'kysely';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { newId } from '#bff/platform/ids';
import type { AuditEventName } from '#bff/platform/security-events';

export interface AuditEvent {
  event: AuditEventName;
  userId: string;
  requestId: string | null;
}

export async function withAuditEvent<T>(
  db: Kysely<DatabaseSchema>,
  { event, userId, requestId }: AuditEvent,
  change: (tx: Transaction<DatabaseSchema>) => Promise<T | undefined>,
): Promise<T | undefined> {
  return db.transaction().execute(async (tx) => {
    const changed = await change(tx);
    if (changed !== undefined) {
      await tx.insertInto('audit_events').values({ id: newId(), event, user_id: userId, request_id: requestId }).execute();
    }
    return changed;
  });
}
