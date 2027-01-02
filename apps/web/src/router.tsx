import { type AnyRouter, createRouter as createTanStackRouter } from '@tanstack/react-router';
import { APP_ERROR_CODES, drawsNativeTabs } from '@tooday/shared';
import * as v from 'valibot';
import { getCspNonce } from '@/app/csp-nonce';
import { retryIdempotent } from '@/app/idempotent-retry';
import { importOrReload } from '@/app/import-or-reload';
import { openAppAccount } from '@/app/native-bridge/account-open';
import { type NativeConnection, startNativeConnection } from '@/app/native-bridge/connection';
import { endAppSession } from '@/app/native-bridge/session-end';
import { createSessionReconnect, type SessionReconnect } from '@/app/native-bridge/session-reconnect';
import { detectNativeTransport } from '@/app/native-bridge/transport';
import { createNativeReady, handleNativeBack, type NativeChromeSource } from '@/app/native-chrome';
import { connectNativeTabs } from '@/app/native-tabs';
import { reopenPage } from '@/app/reopen-page';
import { receivesSessionCookies } from '@/app/ssr-headers';
import { subscribeTaskEvents } from '@/app/task-events';
import { createTrpc } from '@/app/trpc.ts';
import { authHydrationSchema, createAuthServerCache } from '@/entities/auth/server-cache';
import { createTaskCacheSession } from '@/entities/task/cache-session';
import { taskHydrationSchema } from '@/entities/task/hydration';
import { AccountChangedError, SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import type { OpenAccountScreen } from '@/features/auth/settings-security-section';
import { activeTab, tabDestination } from '@/routes/_app/_tabs/-tabs';
import { routeTree } from '@/routeTree.gen.ts';
import { useT } from '@/shared/i18n';
import { parseOutput } from '@/shared/parse-output';
import { hasAppErrorCode, hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/trpc-error';
import { closeTopSheet, isAnySheetOpen, subscribeOpenSheets } from '@/shared/ui/open-sheets';

const hydrationSchema = v.object({ taskData: v.nullable(taskHydrationSchema), auth: authHydrationSchema });

function NotFound() {
  const t = useT();
  return (
    <div>
      <h1>{t.notFound.code}</h1>
      <p>{t.notFound.message}</p>
    </div>
  );
}

function toTaskReadError(error: unknown): unknown {
  // T052 v1.2: SYNC_CURSOR_EXPIRED(appCode) 또는 옛 412 응답 → 캐시가 스냅샷부터 다시 받는다
  if (
    hasAppErrorCode(error, APP_ERROR_CODES.SYNC_CURSOR_EXPIRED) ||
    hasTrpcErrorCode(error, TRPC_ERROR_CODES.preconditionFailed)
  ) {
    return new SyncCursorExpiredError({ cause: error });
  }
  if (hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED)) return new AccountChangedError({ cause: error });
  return error;
}

function readTasks<T>(request: Promise<T>): Promise<T> {
  return request.catch((error: unknown) => {
    throw toTaskReadError(error);
  });
}

export function nativeChromeSource(router: AnyRouter, userAgent: string): NativeChromeSource {
  const drawsTabs = drawsNativeTabs(userAgent);
  return {
    current: () => {
      const inTabs = router.state.matches.some((match) => match.routeId === '/_app/_tabs');
      return {
        tab: inTabs && drawsTabs ? activeTab(router.state.location.pathname) : null,
        sheetOpen: isAnySheetOpen(),
        canGoBack: router.history.canGoBack(),
      };
    },
    subscribe: (onChange) => {
      const stops = [router.subscribe('onResolved', onChange), subscribeOpenSheets(onChange)];
      return () => {
        for (const stop of stops) stop();
      };
    },
  };
}

export function getRouter() {
  const nativeConnection: Promise<NativeConnection> =
    typeof window === 'undefined' ? Promise.resolve({ kind: 'browser' }) : startNativeConnection(detectNativeTransport(window));
  const askAppToReconnect = createSessionReconnect(nativeConnection);
  void nativeConnection.then((connection) => {
    if (connection.kind !== 'app') return;
    connectNativeTabs(
      connection.bridge,
      (tab) => {
        const to = tabDestination(router.latestLocation.pathname, tab);
        if (to) void router.navigate({ to });
      },
      connection.tabBarHeight,
    );
    handleNativeBack(connection.bridge, {
      closeTopSheet,
      canGoBack: () => router.history.canGoBack(),
      goBack: () => router.history.back(),
    });
  });
  const announceNativeReady = createNativeReady(nativeConnection, () => nativeChromeSource(router, navigator.userAgent));
  let handedOver: SessionReconnect | undefined;
  function reconnectSession(): Promise<SessionReconnect> {
    const answer = handedOver;
    handedOver = undefined;
    return answer ? Promise.resolve(answer) : askAppToReconnect();
  }
  const { sessionRpc, rpcFor } = createTrpc({
    onSessionLost: ({ checkingUser }) => {
      if (checkingUser && !auth.hasUser()) return;
      leaveForLogin();
    },
    onAccountChanged: reopenPage,
  });

  function taskTransportFor(userId: string): TaskTransport {
    const { task } = rpcFor(userId);
    return {
      snapshot: (scope, signal) => readTasks(task.snapshot.query(scope, { signal })),
      changes: (request, signal) => readTasks(task.changes.query(request, { signal })),
      update: (input, signal) => task.update.mutate(input, { signal }),
      // T066: 생성은 클라이언트 ID를 실어 멱등이고 삭제도 멱등이므로(T317), 롤링 배포 중 네트워크 오류·5xx는 같은 ID로 다시 보낸다.
      create: (input, signal) => retryIdempotent(() => task.create.mutate(input, { signal }), { signal }),
      remove: (id, signal) => retryIdempotent(() => task.delete.mutate({ id }, { signal }), { signal }),
      createProject: (input, signal) => retryIdempotent(() => task.createProject.mutate(input, { signal }), { signal }),
      subscribe: (onChange) => {
        let active = true;
        let close = () => {};
        const open = () => {
          close = subscribeTaskEvents({
            userId,
            onChange,
            onSessionLost: () =>
              void reconnectOrLeave().then((renewed) => {
                if (renewed && active) open();
              }),
            onAccountChanged: reopenPage,
          });
        };
        open();
        return () => {
          active = false;
          close();
        };
      },
      summaries: (signal) => readTasks(task.projects.query(undefined, { signal })),
      insights: (input, signal) => readTasks(task.insights.query(input, { signal })),
    };
  }

  const taskCacheSession = createTaskCacheSession(taskTransportFor, typeof window !== 'undefined');
  const auth = createAuthServerCache({
    getCurrentUser: async (signal) => {
      if (!(await receivesSessionCookies())) return { user: null };
      try {
        return await sessionRpc.getCurrentUser.query(undefined, { signal });
      } catch (error) {
        if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized)) return { user: null };
        throw error;
      }
    },
    login: async (input, signal) => (await sessionRpc.login.mutate(input, { signal })).user,
    signup: async (input, signal) => (await sessionRpc.signup.mutate(input, { signal })).user,
    logout: async (signal) => {
      // 웹은 리프레시 쿠키로 폐기한다 — body는 비운다(네이티브만 refreshToken을 싣는다)
      await sessionRpc.logout.mutate({}, { signal });
    },
    changePassword: async (userId, input, signal) => {
      await rpcFor(userId).auth.changePassword.mutate(input, { signal });
    },
    logoutAll: async (userId, signal) => {
      await rpcFor(userId).auth.logoutAll.mutate(undefined, { signal });
    },
    deleteAccount: async (userId, input, signal) => {
      await rpcFor(userId).auth.deleteAccount.mutate(input, { signal });
    },
    clearUserData: () => taskCacheSession.clear(),
    accountChanged: reopenPage,
    signedOut: () =>
      void endAppSession(nativeConnection).then((ended) => {
        if (ended === 'not-in-app') return router.navigate({ to: '/login' });
        if (ended === 'ended') handedOver = 'signed-out';
        return router.navigate({ to: '/' });
      }),
  });
  async function importSignedInCode() {
    const { createSessionView, createTaskServerCache } = await import('@/routes/_app/-signed-in');
    auth.provideView(createSessionView);
    taskCacheSession.provideCache(createTaskServerCache);
  }
  const loadSignedInCode = (signal?: AbortSignal) => importOrReload(importSignedInCode, signal);
  const prefetchSignedInCode = () => void importSignedInCode().catch(() => {});
  async function endSession() {
    await auth.clear();
  }
  const openAccountScreen: OpenAccountScreen = async (screen) => {
    const answer = await openAppAccount(nativeConnection, screen);
    if (answer === 'completed' && screen === 'delete-account') await endSession();
    return answer;
  };
  async function reconnectOrLeave() {
    const answer = await askAppToReconnect();
    if (answer === 'renewed' && (await auth.reloadUser().catch(() => null))) {
      await router.invalidate();
      return true;
    }
    await endSession();
    if (answer === 'not-in-app') await router.navigate({ to: '/login', replace: true });
    else {
      handedOver = answer === 'signed-out' ? answer : 'unknown';
      await router.navigate({ to: '/', replace: true });
    }
    return false;
  }
  function leaveForLogin() {
    void reconnectOrLeave();
  }

  const router = createTanStackRouter({
    routeTree,
    context: {
      taskCacheSession,
      auth,
      prefetchSignedInCode,
      loadSignedInCode,
      endSession,
      nativeConnection,
      reconnectSession,
      openAccountScreen,
      announceNativeReady,
    },
    dehydrate: () => ({ taskData: taskCacheSession.dehydrate(), auth: auth.dehydrate() }),
    hydrate: async (state) => {
      const parsed = parseOutput('hydration', hydrationSchema, state);
      auth.hydrate(parsed.auth);
      if (!parsed.taskData) return;
      const canRestore = await loadSignedInCode().then(
        () => true,
        () => false,
      );
      if (canRestore) taskCacheSession.hydrate(parsed.taskData);
    },
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    defaultNotFoundComponent: NotFound,
    // T052 B: 요청별 CSP nonce — 하이드레이션 인라인 스크립트와 모듈 스크립트에 실린다(start.ts가 헤더를 건다)
    ssr: { nonce: getCspNonce() },
  });

  // 요청 중 리다이렉트나 렌더 중단도 서버 컬렉션·타이머를 남기지 않는다.
  router.serverSsrLifecycle = {
    ...router.serverSsrLifecycle,
    onServerSsrAttach: [
      ...(router.serverSsrLifecycle?.onServerSsrAttach ?? []),
      (ssr) =>
        ssr.onCleanup(() => {
          void Promise.all([taskCacheSession.clear(), auth.dispose()]);
        }),
    ],
  };

  return router;
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
