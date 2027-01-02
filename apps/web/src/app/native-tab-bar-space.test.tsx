// @vitest-environment jsdom
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { User } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNativeBridge } from '@/app/native-bridge/protocol';
import { fakeTransport } from '@/app/native-bridge/transport.fixture';
import { connectNativeTabs, DEFAULT_NATIVE_TAB_BAR_HEIGHT, resetNativeTabBarHeight } from '@/app/native-tabs';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import { createSessionView } from '@/entities/auth/session-view';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { createOnlineOnlyTransport } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { routeTree } from '@/routeTree.gen';
import { getDictionary, resolveLocale } from '@/shared/i18n';

vi.mock('@tanstack/react-devtools', () => ({ TanStackDevtools: () => null }));
const request = vi.hoisted(() => ({ userAgent: '' }));
vi.mock('@tanstack/react-start/server', () => ({
  getRequestHeader: (name: string) => (name === 'User-Agent' ? request.userAgent : undefined),
}));

const t = getDictionary(resolveLocale(undefined));
const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const cleanups: (() => Promise<unknown>)[] = [];

afterEach(async () => {
  cleanup();
  resetNativeTabBarHeight();
  await Promise.all(cleanups.splice(0).map((run) => run()));
});

function openToday(userAgent: string, announceNativeReady = () => {}) {
  request.userAgent = userAgent;
  const unused = () => Promise.reject(new Error('쓰지 않는 요청'));
  const { transport } = createOnlineOnlyTransport();
  const taskCacheSession = createTaskCacheSession(() => transport, false);
  taskCacheSession.provideCache(createTaskServerCache);
  const auth = createAuthServerCache({
    getCurrentUser: async () => ({ user: USER }),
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
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/today'] }),
    context: {
      taskCacheSession,
      auth,
      prefetchSignedInCode: () => {},
      loadSignedInCode: async () => {},
      endSession: () => auth.clear(),
      nativeConnection: Promise.resolve({ kind: 'browser' } as const),
      openAccountScreen: async () => 'not-in-app' as const,
      announceNativeReady,
      reconnectSession: async () => 'not-in-app' as const,
    },
  });
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  render(<RouterProvider router={router} />, { container: document });
  return router;
}

describe('앱이 탭바를 그릴 때의 빈칸 (T475)', () => {
  it('User-Agent에 지금 버전의 표시가 있으면 웹 탭바 대신 앱 탭바 높이의 빈칸을 둔다', async () => {
    openToday('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 TooDayTabs/1');

    const space = await screen.findByTestId('native-tab-bar-space');
    expect(screen.queryByRole('navigation', { name: t.nav.label })).toBeNull();
    expect(space.style.getPropertyValue('--x-height')).toBe(`${DEFAULT_NATIVE_TAB_BAR_HEIGHT}px`);

    const fake = fakeTransport();
    connectNativeTabs(createNativeBridge(fake.transport), () => {});
    act(() => fake.answer({ jsonrpc: '2.0', method: 'layout.changed', params: { tabBarHeight: 83 } }));
    await waitFor(() => expect(space.style.getPropertyValue('--x-height')).toBe('83px'));
  });

  it.each([
    ['표시가 없다', 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15'],
    ['버전이 다르다', 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 TooDayTabs/2'],
  ])('%s면 웹 탭바를 그린다', async (_, userAgent) => {
    openToday(userAgent);

    await screen.findByRole('navigation', { name: t.nav.label });
    expect(screen.queryByTestId('native-tab-bar-space')).toBeNull();
  });
});

describe('웹이 준비됐다는 알림 (T476)', () => {
  it('화면을 그린 뒤 앱에 준비됐다고 한 번 알린다', async () => {
    const announceNativeReady = vi.fn();
    const router = openToday('Mozilla/5.0 TooDayTabs/1', announceNativeReady);

    await screen.findByTestId('native-tab-bar-space');
    expect(announceNativeReady).toHaveBeenCalledTimes(1);

    await act(() => router.invalidate());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(announceNativeReady).toHaveBeenCalledTimes(1);
  });
});
