import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AccessTokenService } from '#bff/modules/auth/access-token';
import { checkClaims, checkSession, type SessionLivenessDeps } from '#bff/modules/auth/session-liveness';
import { extractAccessToken } from '#bff/modules/auth/token';
import type { SessionConfig } from '#bff/platform/config/session';
import { DOMAIN_ERROR_CODES, domainErrorMessage } from '#bff/platform/errors';
import { errorResponse } from '#bff/platform/http';

export interface RequireAuthDeps extends SessionLivenessDeps {
  accessTokens: AccessTokenService;
  whenUnverifiable: (c: Context) => Response;
}

/** 인증된 라우트가 c.get('auth')로 userId를 꺼내 쓰게 하는 Hono 변수 타입 */
export type AuthedEnv = {
  Variables: { auth: { userId: string; isSessionStillLive: () => Promise<boolean> } };
};

/**
 * tRPC 밖의 Hono 라우트(SSE 등)용 인증 가드.
 * protectedProcedure와 동일한 규칙(액세스 JWT 검증 + 세션 라이브니스 → 미인증 시 401, 확인 불가 시 라우트가 정한 답)을
 * session-liveness로 공유해, 인증 로직이 두 벌로 갈라지지 않게 한다.
 */
export function requireAuth(
  { accessCookieName }: Pick<SessionConfig, 'accessCookieName'>,
  { accessTokens, whenUnverifiable, ...liveness }: RequireAuthDeps,
) {
  return createMiddleware<AuthedEnv>(async (c, next) => {
    const token = extractAccessToken({ c, cookieName: accessCookieName });
    const session = await checkSession({ token, accessTokens, ...liveness });
    if (session.status === 'unverifiable') return whenUnverifiable(c);
    if (session.status === 'rejected') {
      const code = DOMAIN_ERROR_CODES.UNAUTHENTICATED;
      return errorResponse({ c, status: 401, code, message: domainErrorMessage(code) });
    }
    const { claims } = session;
    c.set('auth', {
      userId: claims.userId,
      isSessionStillLive: async () => (await checkClaims({ claims, ...liveness })).status === 'live',
    });
    await next();
  });
}
