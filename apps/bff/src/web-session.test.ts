import { describe, expect, it } from 'bun:test';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND, TRPC_ENDPOINT } from '@tooday/shared';
import { InMemoryUserStore } from '#bff/modules/auth/adapters/memory';
import { InMemoryWebTicketStore } from '#bff/modules/auth/adapters/memory/web-tickets';
import { WEB_SESSION_PATH, WEB_TICKET_HEADER } from '#bff/modules/auth/web-session';
import { loadConfig } from '#bff/platform/config';
import type { Logger } from '#bff/platform/logging';
import { memoryStores, testApp } from '#bff/testing';

const baseConfig = { ...loadConfig({ NODE_ENV: 'test' }), sessionStoreRetry: { everyMs: 0, withinMs: 0 } };
const ORIGIN = 'http://localhost:3000';

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

const sessionIdOf = (accessToken: string): string => {
  const [, payload = ''] = accessToken.split('.');
  return (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sid: string }).sid;
};

const cookieValue = (res: Response, name: string): string | null => {
  for (const line of res.headers.getSetCookie()) {
    const [pair = ''] = line.split(';');
    const [key, ...rest] = pair.split('=');
    if (key === name) return rest.join('=');
  }
  return null;
};

function setup({ enabled = true, ipLimit = 30, brokenRedeem = false } = {}) {
  const config = {
    ...baseConfig,
    webTicketsEnabled: enabled,
    rateLimits: { ...baseConfig.rateLimits, webSessionIp: { limit: ipLimit, windowMs: 60_000 } },
  };
  const logged: string[] = [];
  const record: Logger['info'] = (message, fields) => void logged.push(JSON.stringify({ message, fields }));
  const logger: Logger = { info: record, warn: record, error: record };
  const inner = new InMemoryWebTicketStore();
  const redeemed: string[] = [];
  const webTickets = {
    issue: (parentSessionId: string) => inner.issue(parentSessionId),
    redeem: async (ticket: string) => {
      redeemed.push(ticket);
      if (brokenRedeem) throw new Error('store down');
      return inner.redeem(ticket);
    },
  };
  const users = new InMemoryUserStore();
  const cutoff = { movedPastSessionStart: false };
  const real = users.getSessionCutoff.bind(users);
  users.getSessionCutoff = async (userId) => {
    const current = await real(userId);
    return cutoff.movedPastSessionStart ? { ...current, validAfterSeconds: Math.floor(Date.now() / 1000) + 3600 } : current;
  };
  const app = testApp({ config, ...memoryStores(config, users), webTickets, logger });
  const call = (procedure: string, input: unknown, headers: Record<string, string>) =>
    app.request(`${TRPC_ENDPOINT}/${procedure}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
      body: JSON.stringify(input),
    });
  const native = { [CLIENT_KIND_HEADER]: NATIVE_CLIENT_KIND };
  const signup = async (): Promise<Tokens> => {
    const res = await call('auth.signup', { email: 'web@tooday.app', password: 'tooday-web-session-pw', name: '웹' }, native);
    expect(res.status).toBe(200);
    return ((await res.json()) as { result: { data: Tokens } }).result.data;
  };
  const ticketFor = async ({ accessToken }: Tokens): Promise<string> => {
    const res = await call('auth.issueWebTicket', undefined, { ...native, Authorization: `Bearer ${accessToken}` });
    expect(res.status).toBe(200);
    return ((await res.json()) as { result: { data: { ticket: string } } }).result.data.ticket;
  };
  const open = (headers: Record<string, string> = {}) => app.request(WEB_SESSION_PATH, { headers });
  const withTicket = (ticket: string) => open({ [WEB_TICKET_HEADER]: ticket });
  const currentUser = (accessToken: string) =>
    app.request(`${TRPC_ENDPOINT}/auth.getCurrentUser`, {
      headers: { Cookie: `${config.accessCookieName}=${accessToken}` },
    });
  const refresh = ({ refreshToken }: Tokens) => call('auth.refresh', { refreshToken }, native);
  const logout = ({ accessToken, refreshToken }: Tokens) =>
    call('auth.logout', { refreshToken }, { ...native, Authorization: `Bearer ${accessToken}` });
  return { app, config, users, cutoff, signup, ticketFor, open, withTicket, currentUser, refresh, logout, redeemed, logged };
}

describe('GET /auth/web-session (T430)', () => {
  it('표를 앱 세션에 딸린 웹 세션 쿠키로 바꾸고, 빈 200과 no-store로 답한다', async () => {
    const { config, signup, ticketFor, withTicket, currentUser } = setup();
    const tokens = await signup();
    const res = await withTicket(await ticketFor(tokens));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const access = cookieValue(res, config.accessCookieName);
    expect(access).not.toBeNull();
    expect(cookieValue(res, config.refreshCookieName)).not.toBeNull();
    expect(sessionIdOf(access ?? '')).not.toBe(sessionIdOf(tokens.accessToken));
    const me = await currentUser(access ?? '');
    expect(((await me.json()) as { result: { data: { user: { email: string } | null } } }).result.data.user?.email).toBe(
      'web@tooday.app',
    );
  });

  it('표는 한 번만 쓴다. 두 번째는 401이고 쿠키를 건드리지 않는다', async () => {
    const { signup, ticketFor, withTicket } = setup();
    const ticket = await ticketFor(await signup());
    expect((await withTicket(ticket)).status).toBe(200);
    const again = await withTicket(ticket);
    expect(again.status).toBe(401);
    expect(again.headers.getSetCookie()).toEqual([]);
    expect(again.headers.get('cache-control')).toBe('no-store');
  });

  it('표가 없거나 64자 hex가 아니면 저장소에 묻지 않고 401이다', async () => {
    const { open, withTicket, redeemed } = setup();
    expect((await open()).status).toBe(401);
    expect((await withTicket('A'.repeat(64))).status).toBe(401);
    expect((await withTicket('a'.repeat(63))).status).toBe(401);
    expect(redeemed).toEqual([]);
  });

  it('요청에 실린 웹 세션 쿠키는 자격으로 보지 않는다', async () => {
    const { config, signup, open } = setup();
    const { accessToken, refreshToken } = await signup();
    const res = await open({ Cookie: `${config.accessCookieName}=${accessToken}; ${config.refreshCookieName}=${refreshToken}` });
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('앱 세션이 끝났으면 표가 있어도 401이다', async () => {
    const { signup, ticketFor, withTicket, logout, logged } = setup();
    const tokens = await signup();
    const ticket = await ticketFor(tokens);
    expect((await logout(tokens)).status).toBe(200);
    const res = await withTicket(ticket);
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(logged.some((line) => line.includes('auth_web_session_rejected') && line.includes('parent'))).toBe(true);
  });

  it('만든 뒤의 확인에서 sessions_valid_after보다 이른 세션이면 웹 세션과 앱 세션을 끝내고 401이다', async () => {
    const { cutoff, signup, ticketFor, withTicket, refresh, logged } = setup();
    const tokens = await signup();
    const ticket = await ticketFor(tokens);
    cutoff.movedPastSessionStart = true;
    const res = await withTicket(ticket);
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toEqual([]);
    cutoff.movedPastSessionStart = false;
    expect((await refresh(tokens)).status).toBe(401);
    expect(logged.some((line) => line.includes('auth_web_session_rejected') && line.includes('cutoff'))).toBe(true);
  });

  it('계정이 없어졌으면 세션을 끝내고 401이다', async () => {
    const { users, signup, ticketFor, withTicket, refresh } = setup();
    const tokens = await signup();
    const ticket = await ticketFor(tokens);
    const real = users.getSessionCutoff.bind(users);
    users.getSessionCutoff = async (userId) => ({ ...(await real(userId)), exists: false });
    const res = await withTicket(ticket);
    users.getSessionCutoff = real;
    expect(res.status).toBe(401);
    expect((await refresh(tokens)).status).toBe(401);
  });

  it('스위치가 꺼져 있으면 404다', async () => {
    const { withTicket, redeemed } = setup({ enabled: false });
    expect((await withTicket('a'.repeat(64))).status).toBe(404);
    expect(redeemed).toEqual([]);
  });

  it('IP 한도를 넘으면 429와 Retry-After다', async () => {
    const { withTicket } = setup({ ipLimit: 2 });
    expect((await withTicket('a'.repeat(64))).status).toBe(401);
    expect((await withTicket('a'.repeat(64))).status).toBe(401);
    const limited = await withTicket('a'.repeat(64));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('cache-control')).toBe('no-store');
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('저장소 예외는 5xx이고 쿠키를 건드리지 않는다', async () => {
    const { withTicket } = setup({ brokenRedeem: true });
    const res = await withTicket('a'.repeat(64));
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('표 값은 로그와 보안 이벤트에 남지 않는다', async () => {
    const { signup, ticketFor, withTicket, logged } = setup();
    const ticket = await ticketFor(await signup());
    expect((await withTicket(ticket)).status).toBe(200);
    expect((await withTicket(ticket)).status).toBe(401);
    expect(logged.some((line) => line.includes('auth_web_session_created'))).toBe(true);
    expect(logged.some((line) => line.includes(ticket.slice(0, 16)) || line.includes(ticket.slice(-16)))).toBe(false);
  });

  it('CORS 사전 요청은 표 헤더를 허용하지 않는다', async () => {
    const { app } = setup();
    const res = await app.request(WEB_SESSION_PATH, {
      method: 'OPTIONS',
      headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-web-ticket' },
    });
    expect((res.headers.get('access-control-allow-headers') ?? '').toLowerCase()).not.toContain('x-web-ticket');
  });
});
