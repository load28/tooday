export const WEB_TICKET_TTL_MS = 60_000;

export interface StoredWebTicket {
  parentSessionId: string;
  expiresAt: number;
}

export function newWebTicket(): string {
  return crypto.getRandomValues(Buffer.alloc(32)).toString('hex');
}

export function hashWebTicket(ticket: string): string {
  return new Bun.CryptoHasher('sha256').update(ticket).digest('hex');
}

export function storedWebTicket(parentSessionId: string, now: number): StoredWebTicket {
  return { parentSessionId, expiresAt: now + WEB_TICKET_TTL_MS };
}

export function redeemableParent(stored: StoredWebTicket | null | undefined, now: number): string | null {
  return stored && now < stored.expiresAt ? stored.parentSessionId : null;
}
