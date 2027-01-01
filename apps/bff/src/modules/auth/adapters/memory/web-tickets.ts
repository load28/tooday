import type { WebTicketStore } from '#bff/modules/auth/ports';
import {
  hashWebTicket,
  newWebTicket,
  redeemableParent,
  type StoredWebTicket,
  storedWebTicket,
} from '#bff/modules/auth/web-ticket';

export class InMemoryWebTicketStore implements WebTicketStore {
  constructor(private readonly tickets = new Map<string, StoredWebTicket>()) {}

  async issue(parentSessionId: string): Promise<string> {
    const ticket = newWebTicket();
    this.tickets.set(hashWebTicket(ticket), storedWebTicket(parentSessionId, Date.now()));
    return ticket;
  }

  async redeem(ticket: string): Promise<string | null> {
    const hash = hashWebTicket(ticket);
    const stored = this.tickets.get(hash);
    this.tickets.delete(hash);
    return redeemableParent(stored, Date.now());
  }
}
