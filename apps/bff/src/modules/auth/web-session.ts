import { webTicketSchema } from '@tooday/shared';
import type { Context } from 'hono';
import * as v from 'valibot';
import type { AccessTokenService } from '#bff/modules/auth/access-token';
import { serializeAccessCookie, serializeRefreshCookie } from '#bff/modules/auth/cookies';
import type { RefreshToken, RefreshTokenStore, UserStore, WebTicketStore } from '#bff/modules/auth/ports';
import { isIssuedBeforeCutoff } from '#bff/modules/auth/session-cutoff';
import { getClientIp, rateLimitIpSubject } from '#bff/platform/client-ip';
import type { BffConfig } from '#bff/platform/config';
import type { Logger } from '#bff/platform/logging';
import { consumeRateLimit } from '#bff/platform/rate-limit/consume';
import type { RateLimiters } from '#bff/platform/rate-limit/ports';
import { logSecurityEvent, requestIdOf, type SecurityEventFields, type SecurityEventName } from '#bff/platform/security-events';

export const WEB_SESSION_PATH = '/auth/web-session';
export const WEB_TICKET_HEADER = 'X-Web-Ticket';

export interface WebSessionDeps {
  config: BffConfig;
  webTickets: Pick<WebTicketStore, 'redeem'>;
  refreshTokens: Pick<RefreshTokenStore, 'issueChild' | 'revoke'>;
  users: Pick<UserStore, 'getSessionCutoff'>;
  accessTokens: Pick<AccessTokenService, 'sign'>;
  rateLimiters: RateLimiters;
  logger: Logger;
}

type Rejection = 'format' | 'ticket' | 'parent' | 'cutoff';

export function createWebSessionHandler(deps: WebSessionDeps) {
  const { config, webTickets, refreshTokens, users, accessTokens, rateLimiters, logger } = deps;

  return async (c: Context) => {
    const clientIp = getClientIp(c, config);
    const event = (name: SecurityEventName, fields: Omit<SecurityEventFields, 'ip' | 'requestId'> = {}) =>
      logSecurityEvent(logger, name, { ...fields, ip: clientIp, requestId: requestIdOf(c) });
    c.header('Cache-Control', 'no-store');

    const limited = await consumeRateLimit({
      rateLimits: config.rateLimits,
      rateLimiters,
      rule: 'webSessionIp',
      subject: rateLimitIpSubject(clientIp),
    });
    if (!limited.allowed) {
      c.header('Retry-After', String(limited.retryAfterSeconds));
      event('rate_limited', { rule: 'webSessionIp', path: WEB_SESSION_PATH });
      return c.body(null, 429);
    }

    const reject = (reason: Rejection, userId?: string) => {
      event('auth_web_session_rejected', { reason, userId });
      return c.body(null, 401);
    };

    const ticket = c.req.header(WEB_TICKET_HEADER);
    if (!v.is(webTicketSchema, ticket)) return reject('format');
    const parentSessionId = await webTickets.redeem(ticket);
    if (parentSessionId === null) return reject('ticket');
    const session = await refreshTokens.issueChild(parentSessionId);
    if (session === null) return reject('parent');
    if (!(await isCurrent(session))) {
      await refreshTokens.revoke(session.token);
      return reject('cutoff', session.userId);
    }

    const accessToken = await accessTokens.sign({ userId: session.userId, sessionId: session.sessionId });
    c.header('Set-Cookie', serializeAccessCookie({ config, token: accessToken }), { append: true });
    c.header('Set-Cookie', serializeRefreshCookie({ config, token: session.token }), { append: true });
    event('auth_web_session_created', { userId: session.userId });
    return c.body(null, 200);
  };

  async function isCurrent(session: RefreshToken): Promise<boolean> {
    const cutoff = await users.getSessionCutoff(session.userId);
    return cutoff.exists && !isIssuedBeforeCutoff(Math.floor(session.sessionCreatedAt / 1000), cutoff.validAfterSeconds);
  }
}
