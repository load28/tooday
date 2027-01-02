// @vitest-environment jsdom
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { User } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReconnect } from '@/app/native-bridge/session-reconnect';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import { createSessionView } from '@/entities/auth/session-view';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { createOnlineOnlyTransport } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { SessionUnavailableError } from '@/routes/-signed-in-user';
import { routeTree } from '@/routeTree.gen';
import { getDictionary, resolveLocale } from '@/shared/i18n';

vi.mock('@tanstack/react-devtools', () => ({ TanStackDevtools: () => null }));
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const t = getDictionary(resolveLocale(undefined));
const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  cleanup();
  await Promise.all(cleanups.splice(0).map((run) => run()));
});

function open(path: string, reconnect: () => Promise<SessionReconnect>) {
  let signedIn = false;
  const unused = () => Promise.reject(new Error('쓰지 않는 요청'));
  const { transport } = createOnlineOnlyTransport();
  const taskCacheSession = createTaskCacheSession(() => transport, false);
  taskCacheSession.provideCache(createTaskServerCache);
  const auth = createAuthServerCache({
    getCurrentUser: async () => ({ user: signedIn ? USER : null }),
    login: unused,
    signup: unused,
    logout: unused,
    changePassword: unused,
    logoutAll: unused,
    deleteAccount: unused,
    clearUserData: () => taskCacheSession.clear(),
    accountChanged: () => {},
    signedOut: () => {},
  });
  auth.provideView(createSessionView);
  const reconnectSession = vi.fn(async () => {
    const answer = await reconnect();
    if (answer === 'renewed') signedIn = true;
    return answer;
  });
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: {
      taskCacheSession,
      auth,
      prefetchSignedInCode: () => {},
      loadSignedInCode: async () => {},
      endSession: () => auth.clear(),
      nativeConnection: Promise.resolve({ kind: 'browser' } as const),
      openAccountScreen: async () => 'not-in-app' as const,
      announceNativeReady: () => {},
      reconnectSession,
    },
  });
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  render(<RouterProvider router={router} />, { container: document });
  return { path: () => router.state.location.pathname, reconnectSession };
}

describe.each(['/', '/today'])('%s에서 사용자가 없을 때', (path) => {
  it('앱 밖이면 /login으로 간다', async () => {
    const page = open(path, async () => 'not-in-app');
    await waitFor(() => expect(page.path()).toBe('/login'));
    expect(page.reconnectSession).toHaveBeenCalledTimes(1);
  });
  it('앱이 세션을 이으면 /today로 들어간다', async () => {
    const page = open(path, async () => 'renewed');
    await waitFor(() => expect(page.path()).toBe('/today'));
    expect(page.reconnectSession).toHaveBeenCalledTimes(1);
  });
  it('앱이 로그아웃 상태면 그 자리에서 기다린다', async () => {
    const page = open(path, async () => 'signed-out');
    await waitFor(() => expect(page.reconnectSession).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(page.path()).toBe(path);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(new SessionUnavailableError('signed-out').message)).toBeNull();
    expect(screen.queryByRole('button', { name: t.session.retry })).toBeNull();
  });
  it('앱의 답을 알 수 없으면 다시 시도 화면을 보인다', async () => {
    const page = open(path, async () => 'unknown');
    await screen.findByRole('button', { name: t.session.retry });
    expect(page.path()).toBe(path);
  });
  it('세션과 무관한 오류는 다시 시도 화면이 아니라 기본 오류 화면을 보인다', async () => {
    open(path, async () => {
      throw new Error('boom');
    });
    await screen.findByText('boom');
    expect(screen.queryByRole('button', { name: t.session.retry })).toBeNull();
  });
});
