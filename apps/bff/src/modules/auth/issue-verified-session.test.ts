import { expect, it, spyOn } from 'bun:test';
import { InMemoryRefreshTokenStore } from '#bff/modules/auth/adapters/memory';
import { issueVerifiedSession } from '#bff/modules/auth/issue-verified-session';
import { rejectionOf } from '#bff/platform/testing';

const STORE_DOWN = new Error('토큰 저장소에 닿지 않는다');

it('그새 비밀번호가 바뀌었으면 세션 폐기가 끝난 뒤에 답하고, 폐기의 실패를 숨기지 않는다', async () => {
  const refreshTokens = new InMemoryRefreshTokenStore({ idleTtlMs: 60_000, absoluteTtlMs: 120_000 });
  const revocation = Promise.withResolvers<void>();
  const revoke = spyOn(refreshTokens, 'revoke').mockReturnValueOnce(revocation.promise);
  let answered = false;
  const rejected = issueVerifiedSession({
    users: { isPasswordCurrent: async () => false },
    refreshTokens,
    verified: { userId: 'user-1', version: 'old' },
  }).finally(() => {
    answered = true;
  });
  const failure = rejectionOf(rejected);
  while (revoke.mock.calls.length === 0) await Bun.sleep(1);
  await Bun.sleep(5);
  expect(answered).toBe(false);
  revocation.reject(STORE_DOWN);
  expect(await failure).toBe(STORE_DOWN);
});
