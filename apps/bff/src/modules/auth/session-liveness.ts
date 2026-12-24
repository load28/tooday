import type { AccessTokenClaims, AccessTokenService } from '#bff/modules/auth/access-token';
import type { RefreshTokenStore, UserStore } from '#bff/modules/auth/ports';
import { isIssuedBeforeCutoff } from '#bff/modules/auth/session-cutoff';
import type { ThrottledWarn } from '#bff/platform/log-throttle';
import { errorMessage, errorStack } from '#bff/platform/logging';
import { type RetryWindow, retryIdempotent } from '#bff/platform/retry-idempotent';

export interface SessionLivenessDeps {
  refreshTokens: RefreshTokenStore;
  users: Pick<UserStore, 'getSessionCutoff'>;
  warnThrottled: ThrottledWarn<'session_check_failed'>;
  retryWindow: RetryWindow;
}

export interface CheckSessionDeps extends SessionLivenessDeps {
  token: string | null;
  accessTokens: AccessTokenService;
}

export type SessionCheck = { status: 'live'; claims: AccessTokenClaims } | { status: 'rejected' } | { status: 'unverifiable' };

/**
 * 인증 핫패스의 단일 규칙 — tRPC 컨텍스트와 Hono 미들웨어(SSE)가 공유한다.
 *
 * 1) 액세스 JWT 서명·만료 검증(무상태)
 * 2) 세션 라이브니스 체크(sid) — 로그아웃/재사용 탐지로 폐기된 세션을 즉시 끊는다
 * 3) sessions_valid_after — iat가 전역 무효화 시각보다 이르면 401 (인덱스에 없는 세션 포함)
 *
 * 유효하고 세션이 살아있으면 live, 아니면 rejected. 저장소가 응답하지 못해 알 수 없으면 unverifiable이고,
 * 이때도 들여보내지 않는다(**fail-closed**, 가용성보다 보안 우선).
 * rejected는 401, unverifiable은 tRPC에서 503(T293), SSE에서 `retry`만 담은 200이다(T334).
 */
export async function checkSession({ token, accessTokens, ...deps }: CheckSessionDeps): Promise<SessionCheck> {
  const claims = token && (await accessTokens.verify(token));
  return claims ? checkClaims({ claims, ...deps }) : { status: 'rejected' };
}

export async function checkClaims({
  claims,
  refreshTokens,
  users,
  warnThrottled,
  retryWindow,
}: SessionLivenessDeps & { claims: AccessTokenClaims }): Promise<SessionCheck> {
  try {
    const [live, cutoff] = await Promise.all([
      retryIdempotent(() => refreshTokens.isSessionLive(claims.sessionId), retryWindow),
      retryIdempotent(() => users.getSessionCutoff(claims.userId), retryWindow),
    ]);
    const valid = live && cutoff.exists && !isIssuedBeforeCutoff(claims.iat, cutoff.validAfterSeconds);
    return valid ? { status: 'live', claims } : { status: 'rejected' };
  } catch (error) {
    warnThrottled('session_check_failed', { message: errorMessage(error), stack: errorStack(error) });
    return { status: 'unverifiable' };
  }
}
