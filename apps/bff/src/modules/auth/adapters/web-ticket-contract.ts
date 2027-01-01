import { describe, expect, it, setSystemTime } from 'bun:test';
import type { WebTicketStore } from '#bff/modules/auth/ports';
import { hashWebTicket } from '#bff/modules/auth/web-ticket';

interface WebTicketContractOptions {
  makeStore(): Promise<{ store: WebTicketStore; storedText(): Promise<string> }>;
}

export function describeWebTicketContract({ makeStore }: WebTicketContractOptions): void {
  describe('앱 세션이 내는 표 (T422)', () => {
    const parent = () => crypto.randomUUID();

    it('표는 한 번만 쓰이고, 낸 앱 세션의 id를 돌려준다', async () => {
      const { store } = await makeStore();
      const parentSessionId = parent();
      const ticket = await store.issue(parentSessionId);
      expect(await store.redeem(ticket)).toBe(parentSessionId);
      expect(await store.redeem(ticket)).toBeNull();
    });

    it('모르는 표, 빈 값, 길이가 다른 값은 쓰이지 않고 낸 표를 건드리지 않는다', async () => {
      const { store } = await makeStore();
      const parentSessionId = parent();
      const ticket = await store.issue(parentSessionId);
      for (const wrong of ['0'.repeat(64), '', ticket.slice(0, 63), `${ticket}0`, ticket.toUpperCase()]) {
        expect(await store.redeem(wrong)).toBeNull();
      }
      expect(await store.redeem(ticket)).toBe(parentSessionId);
    });

    it('표는 낸 때부터 60초 직전까지 쓰이고, 60초에는 쓰이지 않으며 지워진다', async () => {
      const { store, storedText } = await makeStore();
      const parentSessionId = parent();
      const issuedAt = Date.now();
      try {
        setSystemTime(new Date(issuedAt));
        const [early, late] = [await store.issue(parentSessionId), await store.issue(parentSessionId)];
        setSystemTime(new Date(issuedAt + 59_999));
        expect(await store.redeem(early)).toBe(parentSessionId);
        setSystemTime(new Date(issuedAt + 60_000));
        expect(await store.redeem(late)).toBeNull();
        expect(await storedText()).not.toContain(hashWebTicket(late));
      } finally {
        setSystemTime();
      }
    });

    it('같은 표를 동시에 여럿이 써도 하나만 앱 세션의 id를 받는다', async () => {
      const { store } = await makeStore();
      const parentSessionId = parent();
      for (let round = 0; round < 20; round += 1) {
        const ticket = await store.issue(parentSessionId);
        const redeemed = await Promise.all(Array.from({ length: 10 }, () => store.redeem(ticket)));
        expect(redeemed.filter((value) => value !== null)).toEqual([parentSessionId]);
      }
    });

    it('저장소에는 표의 해시만 있고 원문은 없다', async () => {
      const { store, storedText } = await makeStore();
      const ticket = await store.issue(parent());
      const stored = await storedText();
      expect(stored).toContain(hashWebTicket(ticket));
      expect(stored).not.toContain(ticket);
    });

    it('표는 64자 hex이고 낼 때마다 다르다', async () => {
      const { store } = await makeStore();
      const parentSessionId = parent();
      const tickets = [await store.issue(parentSessionId), await store.issue(parentSessionId)];
      for (const ticket of tickets) expect(ticket).toMatch(/^[0-9a-f]{64}$/);
      expect(tickets[0]).not.toBe(tickets[1]);
    });
  });
}
