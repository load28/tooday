import { describe, expect, it } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import { InMemoryWebTicketStore } from '#bff/modules/auth/adapters/memory/web-tickets';
import { loadConfig } from '#bff/platform/config';
import type { Logger } from '#bff/platform/logging';
import { memoryStores, testApp } from '#bff/testing';

const baseConfig = { ...loadConfig({ NODE_ENV: 'test' }), sessionStoreRetry: { everyMs: 0, withinMs: 0 } };
const ORIGIN = 'http://localhost:3000';

const sessionIdOf = (accessToken: string): string => {
  const [, payload = ''] = accessToken.split('.');
  return (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sid: string }).sid;
};

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

function setup({ enabled = true, limit = 10 } = {}) {
  const config = {
    ...baseConfig,
    webTicketsEnabled: enabled,
    rateLimits: { ...baseConfig.rateLimits, webTicketUser: { limit, windowMs: 600_000 } },
  };
  const logged: string[] = [];
  const record: Logger['info'] = (message, fields) => void logged.push(JSON.stringify({ message, fields }));
  const logger: Logger = { info: record, warn: record, error: record };
  const inner = new InMemoryWebTicketStore();
  const issuedFor: string[] = [];
  const webTickets = {
    issue: (parentSessionId: string) => {
      issuedFor.push(parentSessionId);
      return inner.issue(parentSessionId);
    },
    redeem: (ticket: string) => inner.redeem(ticket),
  };
  const stores = memoryStores(config);
  const app = testApp({ config, ...stores, webTickets, logger });
  const call = (procedure: string, input: unknown, headers: Record<string, string>) =>
    app.request(`${TRPC_ENDPOINT}/${procedure}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
      body: JSON.stringify(input),
    });
  const native = { [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };
  const signup = async (email = 'ticket@tooday.app'): Promise<Tokens> => {
    const res = await call('auth.signup', { email, password: 'tooday-ticket-password', name: '표' }, native);
    expect(res.status).toBe(200);
    const { result } = (await res.json()) as { result: { data: Tokens } };
    return result.data;
  };
  const issue = (headers: Record<string, string>) => call('auth.issueWebTicket', undefined, headers);
  const bearer = ({ accessToken }: Tokens) => ({ Authorization: `Bearer ${accessToken}` });
  const ticketOf = async (res: Response): Promise<string> => {
    expect(res.status).toBe(200);
    const { result } = (await res.json()) as { result: { data: { ticket: string } } };
    return result.data.ticket;
  };
  return { webTickets, issuedFor, signup, issue, native, bearer, ticketOf, logged };
}

describe('auth.issueWebTicket (T429)', () => {
  it('앱이 Bearer로 보낸 앱 세션에 64자 hex 표를 내고, 표는 그 앱 세션을 가리킨다', async () => {
    const { signup, issue, native, bearer, ticketOf, webTickets } = setup();
    const tokens = await signup();
    const ticket = await ticketOf(await issue({ ...native, ...bearer(tokens) }));
    expect(ticket).toMatch(/^[0-9a-f]{64}$/);
    expect(await webTickets.redeem(ticket)).toBe(sessionIdOf(tokens.accessToken));
    expect(await webTickets.redeem(ticket)).toBeNull();
  });

  it('스위치가 꺼져 있으면 NOT_FOUND이고 표를 만들지 않는다', async () => {
    const { signup, issue, native, bearer, issuedFor } = setup({ enabled: false });
    const tokens = await signup();
    const res = await issue({ ...native, ...bearer(tokens) });
    expect(res.status).toBe(404);
    expect(issuedFor).toEqual([]);
  });

  it('쿠키로 온 세션은 X-Client: native여도 받지 못한다', async () => {
    const { signup, issue, native, issuedFor } = setup();
    const { accessToken } = await signup();
    const res = await issue({ ...native, Cookie: `${baseConfig.accessCookieName}=${accessToken}` });
    expect(res.status).toBe(403);
    expect(issuedFor).toEqual([]);
  });

  it('Bearer여도 X-Client: native가 없으면 받지 못한다', async () => {
    const { signup, issue, bearer, issuedFor } = setup();
    const res = await issue(bearer(await signup()));
    expect(res.status).toBe(403);
    expect(issuedFor).toEqual([]);
  });

  it('자격이 없으면 401이다', async () => {
    const { issue, native } = setup();
    expect((await issue(native)).status).toBe(401);
  });

  it('사용자당 한도를 넘으면 429다', async () => {
    const { signup, issue, native, bearer } = setup({ limit: 2 });
    const headers = { ...native, ...bearer(await signup()) };
    expect((await issue(headers)).status).toBe(200);
    expect((await issue(headers)).status).toBe(200);
    expect((await issue(headers)).status).toBe(429);
    const other = await signup('other@tooday.app');
    expect((await issue({ ...native, ...bearer(other) })).status).toBe(200);
  });

  it('표 값은 로그와 보안 이벤트에 남지 않는다', async () => {
    const { signup, issue, native, bearer, ticketOf, logged } = setup();
    const ticket = await ticketOf(await issue({ ...native, ...bearer(await signup()) }));
    expect(logged.some((line) => line.includes('auth_web_ticket_issued'))).toBe(true);
    expect(logged.some((line) => line.includes(ticket.slice(0, 16)) || line.includes(ticket.slice(-16)))).toBe(false);
  });
});
