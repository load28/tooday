import { expect, it, spyOn } from 'bun:test';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import { issueVerifiedSession } from '#bff/modules/auth/issue-verified-session';

it('그새 비밀번호가 바뀌었으면 세션 폐기가 끝난 뒤에 답하고, 폐기의 실패를 숨기지 않는다', async () => {
  const storeDown = new Error('토큰 저장소에 닿지 않는다');
  const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
  const revocation = Promise.withResolvers<void>();
  spyOn(refreshTokens, 'revoke').mockReturnValueOnce(revocation.promise);
  const answer = issueVerifiedSession({
    users: { isPasswordCurrent: async () => false },
    refreshTokens,
    verified: { userId: 'user-1', version: 'old' },
  });
  expect(await Promise.race([answer, Bun.sleep(20).then(() => 'waiting')])).toBe('waiting');
  revocation.reject(storeDown);
  await expect(answer).rejects.toBe(storeDown);
});
