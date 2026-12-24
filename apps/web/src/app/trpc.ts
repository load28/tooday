import type { AppRouter } from '@tooday/bff';
import { APP_ERROR_CODES, TRPC_ENDPOINT } from '@tooday/shared';
import { createTRPCClient, httpLink, type TRPCClient, type TRPCLink } from '@trpc/client';
import { tap } from '@trpc/server/observable';
import { accountUrl, authProcedureOf, bffUrl, sendBff } from '@/app/bff-fetch';
import { refreshSession } from '@/app/refresh-session';
import { responseFreeErrors } from '@/app/response-free-errors';
import type { AuthProcedure } from '@/app/session-cookies';
import { resolveSsrCookieHeaders } from '@/app/ssr-headers';
import { hasAppErrorCode } from '@/shared/trpc-error';

/** 401을 refresh로 자동 복구하지 않을 프로시저 — refresh 자체(재귀 방지) + 로그인/회원가입(401이 정상 응답) */
const NON_REFRESHABLE: ReadonlySet<AuthProcedure | undefined> = new Set(['refresh', 'login', 'signup']);

/**
 * 액세스 토큰(짧은 JWT)이 만료되면 요청이 401로 돌아온다. 클라이언트에서만,
 * refresh(회전)를 한 번 시도해 새 액세스 쿠키를 받은 뒤 원요청을 재시도한다.
 * SSR은 쿠키를 브라우저로 되돌릴 수 없어 여기서 refresh하지 않는다. 사용자를 찾지 못한
 * 화면은 브라우저가 이어서 확인한다(T292).
 */
async function fetchWithRefresh(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  onSessionLost: SessionLostListener,
): Promise<Response> {
  const procedure = authProcedureOf(input);
  const res = await sendBff(input, init);
  if (res.status !== 401 || typeof window === 'undefined' || NON_REFRESHABLE.has(procedure)) {
    return res;
  }
  const unauthorized = new Response(await res.text(), res);
  const refreshed = await refreshSession();
  if (init?.signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError');
  if (!refreshed) {
    // refresh까지 실패 = 세션이 죽었다. 라우터가 비우고 로그인 화면으로 옮긴다 — 폴링 주기를 기다리지 않는다.
    // 사용자를 모르는 채 보낸 확인만 옮기지 않는다. 그 401은 "없음"이라는 답이다(T292).
    onSessionLost({ checkingUser: procedure === 'getCurrentUser' });
    return unauthorized;
  }
  return sendBff(input, init);
}

export type SessionLostListener = (lost: { checkingUser: boolean }) => void;

type BffClient = TRPCClient<AppRouter>;

export interface TrpcContext {
  sessionRpc: Pick<BffClient['auth'], 'getCurrentUser' | 'login' | 'signup' | 'logout'>;
  rpcFor(userId: string): BffClient;
  onSessionLost(listener: SessionLostListener): () => void;
  onAccountChanged(listener: () => void): () => void;
}

function createListeners<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    add(listener: (...args: Args) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify(...args: Args) {
      for (const listener of listeners) listener(...args);
    },
  };
}

export function createTrpc(): TrpcContext {
  const sessionLost = createListeners<Parameters<SessionLostListener>>();
  const accountChanged = createListeners<[]>();
  const reportAccountChanged: TRPCLink<AppRouter> =
    () =>
    ({ op, next }) =>
      next(op).pipe(
        tap({
          error: (error) => {
            if (hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED)) accountChanged.notify();
          },
        }),
      );
  const clientAt = (url: string): BffClient =>
    createTRPCClient<AppRouter>({
      links: [
        reportAccountChanged,
        responseFreeErrors,
        httpLink({
          url,
          fetch: (input, init) => fetchWithRefresh(input, init, sessionLost.notify),
          headers: () => resolveSsrCookieHeaders(),
        }),
      ],
    });
  return {
    sessionRpc: clientAt(bffUrl(TRPC_ENDPOINT)).auth,
    rpcFor: (userId) => clientAt(accountUrl(TRPC_ENDPOINT, userId)),
    onSessionLost: sessionLost.add,
    onAccountChanged: accountChanged.add,
  };
}
