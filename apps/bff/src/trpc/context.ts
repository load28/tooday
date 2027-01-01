import type { TokenPair } from '@tooday/shared';
import { CLIENT_KIND_HEADER, NATIVE_CLIENT_KIND } from '@tooday/shared';
import type { FetchCreateContextFnOptions } from '@trpc/server/adapters/fetch';
import type { Context as HonoContext } from 'hono';
import type { AccessTokenService } from '#bff/modules/auth/access-token';
import { serializeAccessCookie, serializeAuthCookieRemovals, serializeRefreshCookie } from '#bff/modules/auth/cookies';
import { checkSession, type SessionLivenessDeps } from '#bff/modules/auth/session-liveness';
import { isMeantForAnotherAccount, readAccessCredential, readAuthCookie } from '#bff/modules/auth/token';
import { getClientIp } from '#bff/platform/client-ip';
import type { BffConfig } from '#bff/platform/config';
import type { RateLimitRuleName } from '#bff/platform/config/limits';
import type { SseConnectionRegistry } from '#bff/platform/connection-limiter';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import type { Logger } from '#bff/platform/logging';
import type { RateLimiters } from '#bff/platform/rate-limit/ports';
import { RATE_LIMIT_FAILURE_MODES, rateLimitKey } from '#bff/platform/rate-limit/rules';
import type { SecurityEventFields, SecurityEventName } from '#bff/platform/security-events';
import { logSecurityEvent, requestIdOf } from '#bff/platform/security-events';
import type { UserTurns } from '#bff/platform/user-turns';

export interface RequestSession {
  userId: string | null;
  /** 살아 있는 세션의 id(액세스 JWT의 sid). 살아 있지 않으면 null */
  sessionId: string | null;
  unverifiable: boolean;
  accountChanged: boolean;
}

export type TrpcContext = {
  /** 액세스 JWT와 세션 저장소로 확인한다. 부르는 프로시저만 저장소에 묻고, 한 요청(배치)에서는 한 번만 묻는다. */
  session: () => Promise<RequestSession>;
  /** 액세스 JWT의 서명과 만료만 본 userId. 세션이 폐기됐는지는 모르므로 한도를 나누는 데만 쓴다. */
  signedUserId: () => Promise<string | null>;
  /**
   * 요청에 인증 자격증명이 실렸는지 — 액세스 토큰(Bearer 헤더/쿠키) 또는 리프레시 쿠키.
   * 살아 있는 세션이 없을 때 401(무효 → refresh 챌린지)과 200+null(익명)을 가르는 신호다.
   */
  hasCredential: boolean;
  /** 액세스 토큰이 온 길. 표 발급(T429)은 Bearer로 온 앱 세션에만 한다 */
  accessCredentialSource: 'bearer' | 'cookie' | null;
  /** 리프레시 쿠키 — auth.refresh(회전)와 logout(폐기)용 */
  refreshToken: string | null;
  setAuthCookies: (tokens: TokenPair) => void;
  clearAuthCookies: () => void;
  /** T051-A(v1.2): `X-Client: native` 요청 — 이때만 인증 응답 본문에 토큰을 싣는다. */
  isNativeClient: boolean;
  /**
   * T051-A: SSE 연결 레지스트리. D는 closeAllForUser로 연 스트림을 끊는다.
   * T052-A: 이 인스턴스는 즉시, 다른 인스턴스는 Redis가 있으면 `revoked` 메시지로 끊는다.
   */
  sseConnections: SseConnectionRegistry;
  /** T051-A: 레이트 리밋 키에 쓰는 클라이언트 IP (`BFF_TRUSTED_PROXY_HOPS` 기준) */
  clientIp: string;
  requestId: string | null;
  /**
   * T051-A: 규칙 한도를 1회 소모한다. 넘으면 `Retry-After`(초) 헤더를 싣고
   * DomainError(RATE_LIMITED → 429)를 던진다. subject는 IP·userId·해시된 이메일이고, userId는 보안 이벤트에 남긴다.
   */
  rateLimit: (rule: RateLimitRuleName, subject: string, path: string, userId?: string | null) => Promise<void>;
  readTurns: UserTurns;
  /** T051-A: 보안 이벤트 로그 — ip·requestId는 자동으로 채운다. */
  securityEvent: (event: SecurityEventName, fields?: Omit<SecurityEventFields, 'ip' | 'requestId'>) => void;
};

export interface TrpcContextDeps extends SessionLivenessDeps {
  config: BffConfig;
  accessTokens: AccessTokenService;
  rateLimiters: RateLimiters;
  /** T051-A: 보안 이벤트를 남길 로거 */
  logger: Logger;
  sseConnections: SseConnectionRegistry;
  readTurns: UserTurns;
}

export function createContextFactory({
  config,
  accessTokens,
  refreshTokens,
  users,
  warnThrottled,
  retryWindow,
  rateLimiters,
  logger,
  sseConnections,
  readTurns,
}: TrpcContextDeps) {
  return (opts: FetchCreateContextFnOptions, c: HonoContext): TrpcContext => {
    const accessCredential = readAccessCredential({ c, cookieName: config.accessCookieName });
    const accessToken = accessCredential?.token ?? null;
    // 인증 핫패스 — 액세스 JWT 검증 + 세션 라이브니스 체크(즉시 무효화). 유저 조회는 안 탐.
    const readSession = async (): Promise<RequestSession> => {
      const session = await checkSession({ token: accessToken, accessTokens, refreshTokens, users, warnThrottled, retryWindow });
      const userId = session.status === 'live' ? session.claims.userId : null;
      return {
        userId,
        sessionId: session.status === 'live' ? session.claims.sessionId : null,
        unverifiable: session.status === 'unverifiable',
        accountChanged: userId !== null && isMeantForAnotherAccount({ c, userId }),
      };
    };
    let checked: Promise<RequestSession> | undefined;
    const refreshToken = readAuthCookie({ c, cookieName: config.refreshCookieName });
    const clientIp = getClientIp(c, config);
    const requestId = requestIdOf(c);
    const securityEvent: TrpcContext['securityEvent'] = (event, fields = {}) =>
      logSecurityEvent(logger, event, { ...fields, ip: clientIp, requestId });

    return {
      session: () => {
        checked ??= readSession();
        return checked;
      },
      signedUserId: async () => {
        const claims = accessToken ? await accessTokens.verify(accessToken) : null;
        return claims?.userId ?? null;
      },
      hasCredential: accessToken !== null || refreshToken !== null,
      accessCredentialSource: accessCredential?.source ?? null,
      refreshToken,
      setAuthCookies: (tokens) => {
        opts.resHeaders.append('set-cookie', serializeAccessCookie({ config, token: tokens.accessToken }));
        opts.resHeaders.append('set-cookie', serializeRefreshCookie({ config, token: tokens.refreshToken }));
      },
      clearAuthCookies: () => {
        for (const removal of serializeAuthCookieRemovals(config)) {
          opts.resHeaders.append('set-cookie', removal);
        }
      },
      isNativeClient: c.req.header(CLIENT_KIND_HEADER) === NATIVE_CLIENT_KIND,
      sseConnections,
      readTurns,
      clientIp,
      requestId: requestId ?? null,
      securityEvent,
      rateLimit: async (rule, subject, path, userId) => {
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
