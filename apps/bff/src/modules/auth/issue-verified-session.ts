import type { RefreshToken, RefreshTokenStore, UserStore, VerifiedPassword } from '#bff/modules/auth/ports';

export interface IssueVerifiedSessionDeps {
  users: Pick<UserStore, 'isPasswordCurrent'>;
  refreshTokens: Pick<RefreshTokenStore, 'issue' | 'revoke'>;
  verified: VerifiedPassword;
}

export async function issueVerifiedSession({
  users,
  refreshTokens,
  verified,
}: IssueVerifiedSessionDeps): Promise<RefreshToken | null> {
  const session = await refreshTokens.issue(verified.userId);
  if (await users.isPasswordCurrent(verified)) return session;
  await refreshTokens.revoke(session.token);
  return null;
}
