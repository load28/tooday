import type { TokenPair } from '@tooday/shared';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND } from '@tooday/shared';
import type { FetchCreateContextFnOptions } from '@trpc/server/adapters/fetch';
import type { Context as HonoContext } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AccessTokenService } from '#bff/modules/auth/access-token';
import {
  legacyAuthCookieNames,
  serializeAccessCookie,
  serializeAuthCookieRemovals,
  serializeLegacyAuthCookieRemovals,
  serializeRefreshCookie,
} from '#bff/modules/auth/cookies';
import type { RefreshTokenStore, UserStore } from '#bff/modules/auth/ports';
import { verifyLiveSession } from '#bff/modules/auth/session-liveness';
import { extractAccessToken, readAuthCookie } from '#bff/modules/auth/token';
import { getClientIp } from '#bff/platform/client-ip';
import type { BffConfig, RateLimitRuleName } from '#bff/platform/config';
import type { SseConnectionRegistry } from '#bff/platform/connection-limiter';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import type { Logger } from '#bff/platform/logging';
import type { RateLimiters } from '#bff/platform/rate-limit/ports';
import { RATE_LIMIT_FAILURE_MODES, rateLimitKey } from '#bff/platform/rate-limit/rules';
import type { SecurityEventFields, SecurityEventName } from '#bff/platform/security-events';
import { logSecurityEvent, requestIdOf } from '#bff/platform/security-events';

export type TrpcContext = {
  /** 액세스 JWT 검증 결과. pub.* 프로시저는 참조 금지(응답이 공유 캐시에 저장된다). */
  userId: string | null;
  /**
   * 요청에 인증 자격증명이 실렸는지 — 액세스 토큰(Bearer 헤더/쿠키) 또는 리프레시 쿠키.
   * userId가 null일 때 401(무효 → refresh 챌린지)과 200+null(익명)을 가르는 신호다.
   */
  hasCredential: boolean;
  /** 리프레시 쿠키 — auth.refresh(회전)와 logout(폐기)용 */
  refreshToken: string | null;
  setAuthCookies: (tokens: TokenPair) => void;
  clearAuthCookies: () => void;
  /** T051-A(v1.2): `X-Client: native` 요청 — 이때만 인증 응답 본문에 토큰을 싣는다. */
  isNativeClient: boolean;
  /**
   * T051-A: SSE 연결 레지스트리. D는 closeAllForUser로 연 스트림을 끊는다.
   * T052-A: 폐기 브로드캐스트가 있으면 이 인스턴스는 즉시, 다른 인스턴스는 `revoked` 메시지로 끊는다.
   */
  sseConnections: SseConnectionRegistry;
  /** T051-A: 레이트 리밋 키에 쓰는 클라이언트 IP (`BFF_TRUSTED_PROXY_HOPS` 기준) */
  clientIp: string;
  /**
   * T051-A: 규칙 한도를 1회 소모한다. 넘으면 `Retry-After`(초) 헤더를 싣고
   * DomainError(RATE_LIMITED → 429)를 던진다. subject는 IP·userId·해시된 이메일.
   */
  rateLimit: (rule: RateLimitRuleName, subject: string, path: string) => Promise<void>;
  /** T051-A: 보안 이벤트 로그 — ip·requestId는 자동으로 채운다. */
  securityEvent: (event: SecurityEventName, fields?: Omit<SecurityEventFields, 'ip' | 'requestId'>) => void;
};

export interface TrpcContextDeps {
  config: BffConfig;
  accessTokens: AccessTokenService;
  refreshTokens: RefreshTokenStore;
  users: Pick<UserStore, 'getSessionCutoff'>;
  rateLimiters: RateLimiters;
  /** T051-A: 보안 이벤트를 남길 로거 */
  logger: Logger;
  sseConnections: SseConnectionRegistry;
}

export function createContextFactory({
  config,
  accessTokens,
  refreshTokens,
  users,
  rateLimiters,
  logger,
  sseConnections,
}: TrpcContextDeps) {
  return async (opts: FetchCreateContextFnOptions, c: HonoContext): Promise<TrpcContext> => {
    // 인증 핫패스 — 액세스 JWT 검증 + 세션 라이브니스 체크(즉시 무효화). 유저 조회는 안 탐.
    const accessToken = extractAccessToken({
      c,
      cookieName: config.accessCookieName,
      legacyCookieName: config.legacyCookieFallback ? config.legacyAccessCookieName : null,
    });
    const userId = await verifyLiveSession({ token: accessToken, accessTokens, refreshTokens, users });
    const refreshToken = readAuthCookie({
      c,
      cookieName: config.refreshCookieName,
      legacyCookieName: config.legacyCookieFallback ? config.legacyRefreshCookieName : null,
    });
    // 전환기(T052 B): 옛 이름 쿠키가 실려 왔으면 새 쿠키를 쓸 때 같은 속성으로 지운다
    const hasLegacyCookie = legacyAuthCookieNames(config).some((name) => getCookie(c, name) !== undefined);
    const clientIp = getClientIp(c, config);
    const requestId = requestIdOf(c);
    const securityEvent: TrpcContext['securityEvent'] = (event, fields = {}) =>
      logSecurityEvent(logger, event, { ...fields, ip: clientIp, requestId });

    return {
      userId,
      hasCredential: accessToken !== null || refreshToken !== null,
      refreshToken,
      setAuthCookies: (tokens) => {
        opts.resHeaders.append('set-cookie', serializeAccessCookie({ config, token: tokens.accessToken }));
        opts.resHeaders.append('set-cookie', serializeRefreshCookie({ config, token: tokens.refreshToken }));
        if (hasLegacyCookie) {
          for (const removal of serializeLegacyAuthCookieRemovals(config)) {
            opts.resHeaders.append('set-cookie', removal);
          }
        }
      },
      clearAuthCookies: () => {
        for (const removal of serializeAuthCookieRemovals(config)) {
          opts.resHeaders.append('set-cookie', removal);
        }
      },
      isNativeClient: c.req.header(CLIENT_KIND_HEADER) === NATIVE_CLIENT_KIND,
      sseConnections,
      clientIp,
      securityEvent,
      rateLimit: async (rule, subject, path) => {
        const { limit, windowMs } = config.rateLimits[rule];
        const limiter = rateLimiters[RATE_LIMIT_FAILURE_MODES[rule]];
        const result = await limiter.hit(rateLimitKey(rule, subject), limit, windowMs);
        if (result.allowed) return;
        opts.resHeaders.set('retry-after', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))));
        securityEvent('rate_limited', { rule, path, userId: userId ?? undefined });
        throw new DomainError(DOMAIN_ERROR_CODES.RATE_LIMITED);
      },
    };
  };
}
