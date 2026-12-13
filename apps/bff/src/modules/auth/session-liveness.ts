import type { AccessTokenClaims, AccessTokenService } from '#bff/modules/auth/access-token';
import type { RefreshTokenStore, UserStore } from '#bff/modules/auth/ports';
import { isIssuedBeforeCutoff } from '#bff/modules/auth/session-cutoff';

export interface SessionLivenessDeps {
  refreshTokens: RefreshTokenStore;
  users: Pick<UserStore, 'getSessionCutoff'>;
}

export interface VerifyLiveSessionDeps extends SessionLivenessDeps {
  token: string | null;
  accessTokens: AccessTokenService;
}

/**
 * 인증 핫패스의 단일 규칙 — tRPC 컨텍스트와 Hono 미들웨어(SSE)가 공유한다.
 *
 * 1) 액세스 JWT 서명·만료 검증(무상태)
 * 2) 세션 라이브니스 체크(sid) — 로그아웃/재사용 탐지로 폐기된 세션을 즉시 끊는다
 * 3) sessions_valid_after — iat가 전역 무효화 시각보다 이르면 401 (인덱스에 없는 세션 포함)
 *
 * 유효하고 세션이 살아있으면 클레임, 아니면 null. 라이브니스 저장소가 응답하지 못하면
 * **fail-closed**로 거부한다(가용성보다 보안 우선).
 */
export async function verifyLiveClaims({
  token,
  accessTokens,
  refreshTokens,
  users,
}: VerifyLiveSessionDeps): Promise<AccessTokenClaims | null> {
  if (!token) return null;
  const claims = await accessTokens.verify(token);
  if (!claims) return null;
  return (await isSessionStillLive({ claims, refreshTokens, users })) ? claims : null;
}

export async function verifyLiveSession(deps: VerifyLiveSessionDeps): Promise<string | null> {
  return (await verifyLiveClaims(deps))?.userId ?? null;
}

export async function isSessionStillLive({
  claims,
  refreshTokens,
  users,
}: SessionLivenessDeps & { claims: AccessTokenClaims }): Promise<boolean> {
  try {
    const [live, cutoff] = await Promise.all([
      refreshTokens.isSessionLive(claims.sessionId),
      users.getSessionCutoff(claims.userId),
    ]);
    return live && cutoff.exists && !isIssuedBeforeCutoff(claims.iat, cutoff.validAfterSeconds);
  } catch {
    return false;
  }
}
