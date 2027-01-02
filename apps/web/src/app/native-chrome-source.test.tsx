// @vitest-environment jsdom
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { User } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthServerCache } from '@/entities/auth/server-cache';
import { createSessionView } from '@/entities/auth/session-view';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { createOnlineOnlyTransport } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { nativeChromeSource } from '@/router';
import { routeTree } from '@/routeTree.gen';
import { getDictionary, resolveLocale } from '@/shared/i18n';
import { registerOpenSheet } from '@/shared/ui/open-sheets';

vi.mock('@tanstack/react-devtools', () => ({ TanStackDevtools: () => null }));
vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const t = getDictionary(resolveLocale(undefined));
const USER: User = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'one@example.com', name: '하나' };
const NATIVE_TABS = 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 TooDayTabs/1';
const cleanups: (() => unknown)[] = [];

afterEach(async () => {
  cleanup();
  await Promise.all(cleanups.splice(0).map((run) => run()));
});

async function signedInAt(path: string) {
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
      reconnectSession: async () => 'not-in-app' as const,
    },
  });
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  render(<RouterProvider router={router} />, { container: document });
  await waitFor(() => expect(router.state.status).toBe('idle'));
  await waitFor(() => expect(router.state.location.pathname).not.toBe('/'));
  return router;
}

describe('웹이 앱에 알리는 화면 상태 (T476)', () => {
  it('탭 화면이면 그 탭을, 탭이 없는 화면이면 null을, 돌아갈 화면이 있으면 canGoBack을 알린다', async () => {
    const router = await signedInAt('/today');
    const chrome = nativeChromeSource(router, NATIVE_TABS);
    const changes = vi.fn();
    cleanups.push(chrome.subscribe(changes));
    expect(chrome.current()).toEqual({ tab: 'today', sheetOpen: false, canGoBack: false });

    await router.navigate({ to: '/projects' });
    await waitFor(() => expect(chrome.current()).toEqual({ tab: 'projects', sheetOpen: false, canGoBack: true }));

    await router.navigate({ to: '/settings' });
    await waitFor(() => expect(chrome.current()).toEqual({ tab: null, sheetOpen: false, canGoBack: true }));
    expect(changes).toHaveBeenCalled();
  });

  it('시트가 열리면 sheetOpen을 알리고 바뀐 것을 알린다', async () => {
    const router = await signedInAt('/today');
    const chrome = nativeChromeSource(router, NATIVE_TABS);
    const changes = vi.fn();
    cleanups.push(chrome.subscribe(changes));

    cleanups.push(registerOpenSheet(() => {}));

    expect(changes).toHaveBeenCalledOnce();
    expect(chrome.current()).toEqual({ tab: 'today', sheetOpen: true, canGoBack: false });
  });

  it('웹이 탭바를 그리면 탭 화면에서도 tab은 null이다', async () => {
    const router = await signedInAt('/today');
    await screen.findByRole('navigation', { name: t.nav.label });

    expect(nativeChromeSource(router, 'Mozilla/5.0 TooDayTabs/2').current().tab).toBeNull();
  });
});
