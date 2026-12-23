import type { RefreshToken, RefreshTokenStore, RotateHooks, UserStore } from '#bff/modules/auth/ports';
import { isIssuedBeforeCutoff } from '#bff/modules/auth/session-cutoff';

export interface RenewSessionDeps extends RotateHooks {
  users: Pick<UserStore, 'getSessionCutoff'>;
  refreshTokens: Pick<RefreshTokenStore, 'findUnrotatedUserId' | 'rotate' | 'revoke'>;
  presented: string;
}

export async function renewSession({
  users,
  refreshTokens,
  presented,
  onReuseDetected,
}: RenewSessionDeps): Promise<RefreshToken | null> {
  const userId = await refreshTokens.findUnrotatedUserId(presented);
  const cutoff = userId === null ? null : await users.getSessionCutoff(userId);

  const rotated = await refreshTokens.rotate(presented, { onReuseDetected });
  if (!rotated) return null;
  // 세션 패밀리 생성 시각이 sessions_valid_after보다 이르면 거부 (인덱스에 없어 폐기되지 않은 토큰 포함)
  if (cutoff?.exists && !isIssuedBeforeCutoff(Math.floor(rotated.sessionCreatedAt / 1000), cutoff.validAfterSeconds)) {
    return rotated;
  }
  await refreshTokens.revoke(rotated.token);
  return null;
}
