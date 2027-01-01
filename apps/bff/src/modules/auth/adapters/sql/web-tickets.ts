import { type Kysely, sql } from 'kysely';
import type { WebTicketStore } from '#bff/modules/auth/ports';
import { hashWebTicket, newWebTicket, redeemableParent, storedWebTicket } from '#bff/modules/auth/web-ticket';
import { JOB_LOCK_NAMESPACE } from '#bff/platform/db/job-lock';
import type { DatabaseSchema } from '#bff/platform/db/schema';

const EXPIRED_SWEEP_LIMIT = 100;
const EXPIRED_SWEEP_LOCK_NAME = 'web-ticket-sweep';

export class SqlWebTicketStore implements WebTicketStore {
  constructor(private readonly db: Kysely<DatabaseSchema>) {}

  async issue(parentSessionId: string): Promise<string> {
    const now = Date.now();
    const ticket = newWebTicket();
    const { expiresAt } = storedWebTicket(parentSessionId, now);
    await this.sweepExpired(now);
    await this.db
      .insertInto('web_tickets')
      .values({ ticket_hash: hashWebTicket(ticket), parent_session_id: parentSessionId, expires_at: new Date(expiresAt) })
      .execute();
    return ticket;
  }

  async redeem(ticket: string): Promise<string | null> {
    const row = await this.db
      .deleteFrom('web_tickets')
      .where('ticket_hash', '=', hashWebTicket(ticket))
      .returning(['parent_session_id', 'expires_at'])
      .executeTakeFirst();
    return redeemableParent(row && { parentSessionId: row.parent_session_id, expiresAt: row.expires_at.getTime() }, Date.now());
  }

  private async sweepExpired(now: number): Promise<void> {
    await this.db.transaction().execute(async (tx) => {
      const { rows } = await sql<{ locked: boolean }>`
        select pg_try_advisory_xact_lock(${JOB_LOCK_NAMESPACE}, hashtext(${EXPIRED_SWEEP_LOCK_NAME})) as locked
      `.execute(tx);
      if (rows[0]?.locked !== true) return;
      await sql`
        delete from web_tickets where ticket_hash in (
          select ticket_hash from web_tickets where expires_at <= ${new Date(now)} order by expires_at limit ${EXPIRED_SWEEP_LIMIT}
        )
      `.execute(tx);
    });
  }
}
