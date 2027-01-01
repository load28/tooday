import type { User } from '@tooday/shared';
import type { RouterAppContext } from '@/router-context';

export class SessionUnavailableError extends Error {
  constructor(readonly reason: 'signed-out' | 'unknown') {
    super('로그인 상태를 확인하지 못했습니다.');
    this.name = 'SessionUnavailableError';
  }
}

export async function resolveSignedInUser(context: Pick<RouterAppContext, 'auth' | 'reconnectSession'>): Promise<User | null> {
  const user = await context.auth.resolveUser();
  if (user) return user;
  const reconnect = await context.reconnectSession();
  if (reconnect === 'not-in-app') return null;
  if (reconnect === 'signed-out') throw new SessionUnavailableError('signed-out');
  const renewed = reconnect === 'renewed' ? await context.auth.reloadUser() : null;
  if (!renewed) throw new SessionUnavailableError('unknown');
  return renewed;
}
