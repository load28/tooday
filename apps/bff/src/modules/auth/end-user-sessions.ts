import type { RefreshTokenStore, UserStore } from '#bff/modules/auth/ports';
import { currentSessionCutoffSeconds } from '#bff/modules/auth/session-cutoff';
import type { SessionCutoffEvent } from '#bff/platform/security-events';

export interface EndUserSessionsDeps {
  users: Pick<UserStore, 'setSessionsValidAfter'>;
  refreshTokens: Pick<RefreshTokenStore, 'revokeAllForUser'>;
  userId: string;
  event: SessionCutoffEvent;
  requestId: string | null;
}

export async function endUserSessions({ users, refreshTokens, userId, event, requestId }: EndUserSessionsDeps): Promise<void> {
  await users.setSessionsValidAfter({ userId, validAfterSeconds: currentSessionCutoffSeconds(), event, requestId });
  await refreshTokens.revokeAllForUser(userId);
}
