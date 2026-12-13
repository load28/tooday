import type { RefreshTokenStore, UserStore } from '#bff/modules/auth/ports';
import { currentSessionCutoffSeconds } from '#bff/modules/auth/session-cutoff';

export interface EndUserSessionsDeps {
  users: Pick<UserStore, 'setSessionsValidAfter'>;
  refreshTokens: Pick<RefreshTokenStore, 'revokeAllForUser'>;
  userId: string;
}

export async function endUserSessions({ users, refreshTokens, userId }: EndUserSessionsDeps): Promise<void> {
  await users.setSessionsValidAfter(userId, currentSessionCutoffSeconds());
  await refreshTokens.revokeAllForUser(userId);
}
