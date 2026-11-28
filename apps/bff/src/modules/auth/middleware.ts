import type { AccessTokenService } from '@bff/modules/auth/access-token';
import type { RefreshTokenStore, UserStore } from '@bff/modules/auth/ports';
import { verifyLiveSession } from '@bff/modules/auth/session-liveness';
import { extractAccessToken } from '@bff/modules/auth/token';
import { DOMAIN_ERROR_CODES, domainErrorMessage } from '@bff/platform/errors';
import { errorResponse } from '@bff/platform/http';
import { createMiddleware } from 'hono/factory';

export interface RequireAuthDeps {
  accessTokens: AccessTokenService;
  refreshTokens: RefreshTokenStore;
  users: Pick<UserStore, 'getSessionCutoff'>;
  cookieName: string;
  /** 전환기 옛 액세스 쿠키 이름(T052 B) — 새 이름이 없을 때만 읽는다 */
  legacyCookieName?: string | null;
}

/** 인증된 라우트가 c.get('auth')로 userId를 꺼내 쓰게 하는 Hono 변수 타입 */
export type AuthedEnv = {
  Variables: { auth: { userId: string } };
};

/**
 * tRPC 밖의 Hono 라우트(SSE 등)용 인증 가드.
 * protectedProcedure와 동일한 규칙(액세스 JWT 검증 + 세션 라이브니스 → 미인증 시 401)을
 * verifyLiveSession으로 공유해, 인증 로직이 두 벌로 갈라지지 않게 한다.
 */
export function requireAuth({ accessTokens, refreshTokens, users, cookieName, legacyCookieName }: RequireAuthDeps) {
  return createMiddleware<AuthedEnv>(async (c, next) => {
    const token = extractAccessToken({ c, cookieName, legacyCookieName });
    const userId = await verifyLiveSession({ token, accessTokens, refreshTokens, users });
    if (!userId) {
      return errorResponse({
        c,
        status: 401,
        code: DOMAIN_ERROR_CODES.UNAUTHENTICATED,
        message: domainErrorMessage(DOMAIN_ERROR_CODES.UNAUTHENTICATED),
      });
    }
    c.set('auth', { userId });
    await next();
  });
}
