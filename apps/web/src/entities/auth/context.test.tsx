// @vitest-environment jsdom
import { onlineManager } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { User } from '@tooday/shared';
import type { PropsWithChildren } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthServerCacheProvider, useAuthAction } from '@/entities/auth/context';
import { type AuthServerCache, type AuthTransport, createAuthServerCache } from '@/entities/auth/server-cache';
import type { CommandInput } from '@/shared/command-mutation';

type Commands = AuthServerCache['commands'];
type CommandName = keyof Commands;

const user: User = { id: 'u1', email: 'one@example.com', name: '하나' };
const session = { id: 'current' as const, user };
const inputs: { [K in CommandName]: CommandInput<Commands[K]> } = {
  login: { email: user.email, password: 'password' },
  signup: {
    email: user.email,
    password: 'password',
    name: user.name,
    signupKey: crypto.randomUUID(),
  },
  logout: undefined,
  changePassword: { currentPassword: 'old-password', newPassword: 'new-password' },
  logoutAll: undefined,
  deleteAccount: { password: 'password' },
};
const names = Object.keys(inputs) as CommandName[];
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function setup<K extends CommandName>(name: K) {
  const send = vi.fn(async () => {
    if (!onlineManager.isOnline()) throw new TypeError('Failed to fetch');
  });
  const sendUser = async () => {
    await send();
    return user;
  };
  const clearUserData = vi.fn(async () => {});
  const transport: AuthTransport = {
    getCurrentUser: async () => ({ user }),
    login: sendUser,
    signup: sendUser,
    logout: send,
    changePassword: send,
    logoutAll: send,
    deleteAccount: send,
    clearUserData,
    accountChanged: () => {},
    signedOut: () => {},
  };
  const cache = createAuthServerCache(transport);
  cache.hydrate({ rows: [session], updatedAt: Date.now() });
  const wrapper = ({ children }: PropsWithChildren) => (
    <AuthServerCacheProvider cache={cache}>{children}</AuthServerCacheProvider>
  );
  const { result } = renderHook(() => useAuthAction(name), { wrapper });
  return { cache, clearUserData, send, result, run: () => act(() => result.current.mutate(inputs[name])) };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

describe('오프라인에서 누른 인증 명령 (T273)', () => {
  it.each(names)(
    '%s: 멈추지 않고 실패로 끝나 로그인이 그대로 남고, 온라인이 돼도 저절로 나가지 않으며, 다시 누르면 간다',
    async (name) => {
      const { cache, clearUserData, send, result, run } = setup(name);
      onlineManager.setOnline(false);
      run();
      await advance(100);
      expect(result.current.status).toBe('error');
      expect(result.current.isPaused).toBe(false);
      expect(send).toHaveBeenCalledTimes(1);
      expect(cache.dehydrate().rows).toEqual([session]);
      expect(clearUserData).not.toHaveBeenCalled();

      act(() => onlineManager.setOnline(true));
      await advance(60_000);
      expect(send).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe('error');

      run();
      await advance(100);
      expect(result.current.status).toBe('success');
      expect(send).toHaveBeenCalledTimes(2);
    },
  );
});
