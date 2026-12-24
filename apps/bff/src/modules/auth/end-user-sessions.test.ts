import { expect, it } from 'bun:test';
import { endUserSessions } from '#bff/modules/auth/end-user-sessions';

it('무효화 시각을 저장한 뒤에 토큰을 폐기하고, 폐기가 끝나야 돌아온다 — 폐기가 실패해도 이미 준 액세스 토큰은 막힌다 (T348)', async () => {
  let cutoffStored = false;
  let cutoffStoredBeforeRevoking = false;
  let tokensRevoked = false;
  await endUserSessions({
    users: {
      setSessionsValidAfter: async () => {
        await Bun.sleep(0);
        cutoffStored = true;
      },
    },
    refreshTokens: {
      revokeAllForUser: async () => {
        cutoffStoredBeforeRevoking = cutoffStored;
        await Bun.sleep(0);
        tokensRevoked = true;
      },
    },
    userId: 'user-1',
    event: 'auth_logout_all',
    requestId: null,
  });
  expect({ cutoffStoredBeforeRevoking, tokensRevoked }).toEqual({ cutoffStoredBeforeRevoking: true, tokensRevoked: true });
});
