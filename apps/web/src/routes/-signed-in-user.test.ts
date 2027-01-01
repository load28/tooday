import type { User } from '@tooday/shared';
import { describe, expect, it, vi } from 'vitest';
import type { SessionReconnect } from '@/app/native-bridge/session-reconnect';
import { resolveSignedInUser, SessionUnavailableError } from '@/routes/-signed-in-user';

const user: User = { id: 'u1', email: 'one@example.com', name: '하나' };

function contextWith(options: { current: User | null; reconnect?: SessionReconnect; reloaded?: User | null }) {
  const auth = {
    resolveUser: vi.fn(async () => options.current),
    reloadUser: vi.fn(async () => options.reloaded ?? null),
  };
  const reconnectSession = vi.fn(async () => options.reconnect ?? 'not-in-app');
  return { auth, reconnectSession, context: { auth, reconnectSession } as unknown as Parameters<typeof resolveSignedInUser>[0] };
}

async function reasonOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(SessionUnavailableError);
  return (error as SessionUnavailableError).reason;
}

describe('resolveSignedInUser', () => {
  it('사용자가 있으면 앱에 묻지 않는다', async () => {
    const { context, reconnectSession } = contextWith({ current: user });
    expect(await resolveSignedInUser(context)).toEqual(user);
    expect(reconnectSession).not.toHaveBeenCalled();
  });
  it('앱 밖이면 없음을 돌려준다', async () => {
    const { context, auth } = contextWith({ current: null, reconnect: 'not-in-app' });
    expect(await resolveSignedInUser(context)).toBeNull();
    expect(auth.reloadUser).not.toHaveBeenCalled();
  });
  it('앱이 세션을 이으면 서버에 다시 물어 사용자를 돌려준다', async () => {
    const { context, auth } = contextWith({ current: null, reconnect: 'renewed', reloaded: user });
    expect(await resolveSignedInUser(context)).toEqual(user);
    expect(auth.reloadUser).toHaveBeenCalledTimes(1);
  });
  it('이었는데도 사용자가 없으면 알 수 없음으로 멈춘다', async () => {
    const { context } = contextWith({ current: null, reconnect: 'renewed', reloaded: null });
    expect(await reasonOf(resolveSignedInUser(context))).toBe('unknown');
  });
  it('앱이 로그아웃 상태면 로그인 화면으로 옮기지 않고 기다린다', async () => {
    const { context, auth } = contextWith({ current: null, reconnect: 'signed-out' });
    expect(await reasonOf(resolveSignedInUser(context))).toBe('signed-out');
    expect(auth.reloadUser).not.toHaveBeenCalled();
  });
  it('앱의 답을 알 수 없으면 다시 시도로 멈춘다', async () => {
    const { context } = contextWith({ current: null, reconnect: 'unknown' });
    expect(await reasonOf(resolveSignedInUser(context))).toBe('unknown');
  });
});
