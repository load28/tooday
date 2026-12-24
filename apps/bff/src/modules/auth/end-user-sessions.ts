import type { UserStore } from '#bff/modules/auth/ports';
import { currentSessionCutoffSeconds } from '#bff/modules/auth/session-cutoff';
import type { SessionCutoffEvent } from '#bff/platform/security-events';

export interface EndUserSessionsDeps {
  users: Pick<UserStore, 'setSessionsValidAfter'>;
  revokeSessions: () => Promise<void>;
  userId: string;
  event: SessionCutoffEvent;
  requestId: string | null;
}

export async function endUserSessions({ users, revokeSessions, userId, event, requestId }: EndUserSessionsDeps): Promise<void> {
  await users.setSessionsValidAfter({ userId, validAfterSeconds: currentSessionCutoffSeconds(), event, requestId });
  await revokeSessions();
}
