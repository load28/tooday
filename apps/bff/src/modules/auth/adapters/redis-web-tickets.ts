import type { RedisClient } from 'bun';
import * as v from 'valibot';
import type { WebTicketStore } from '#bff/modules/auth/ports';
import { hashWebTicket, newWebTicket, redeemableParent, storedWebTicket, WEB_TICKET_TTL_MS } from '#bff/modules/auth/web-ticket';

const WEB_TICKET_PREFIX = 'web-ticket:';

const storedWebTicketSchema = v.object({ parentSessionId: v.string(), expiresAt: v.number() });

export class RedisWebTicketStore implements WebTicketStore {
  constructor(private readonly redis: RedisClient) {}

  async issue(parentSessionId: string): Promise<string> {
    const ticket = newWebTicket();
    const value = JSON.stringify(storedWebTicket(parentSessionId, Date.now()));
    await this.redis.send('SET', [this.key(ticket), value, 'PX', String(WEB_TICKET_TTL_MS)]);
    return ticket;
  }

  async redeem(ticket: string): Promise<string | null> {
    const raw = await this.redis.send('GETDEL', [this.key(ticket)]);
    if (typeof raw !== 'string') return null;
    return redeemableParent(v.parse(storedWebTicketSchema, JSON.parse(raw)), Date.now());
  }

  private key(ticket: string): string {
    return `${WEB_TICKET_PREFIX}${hashWebTicket(ticket)}`;
  }
}
