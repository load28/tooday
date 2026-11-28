import { createIsomorphicFn } from '@tanstack/react-start';
import type { AppRouter } from '@tooday/bff';
import { TRPC_ENDPOINT } from '@tooday/shared';
import { createTRPCClient, httpLink, type TRPCClient } from '@trpc/client';

const BFF_URL = import.meta.env.VITE_BFF_URL ?? 'http://localhost:3002';

/** BFF 절대 URL 조립의 단일 소유자 — base URL 배선이 이 모듈 밖으로 새지 않게 한다. */
export function bffUrl(path: string): string {
  return `${BFF_URL}${path}`;
}

// SSR에서만 브라우저가 보낸 세션 쿠키를 BFF로 전달한다.
// 서버 전용 모듈은 server 브랜치에서만 로드 — 클라이언트 번들에서는 컴파일 시 제거된다.
const resolveSsrCookieHeaders = createIsomorphicFn()
  .client((): Record<string, string> => ({}))
  .server(async (): Promise<Record<string, string>> => {
    const { getRequestHeader } = await import('@tanstack/react-start/server');
    const cookie = getRequestHeader('Cookie');
    return cookie ? { cookie } : {};
  });

// 프로시저 이름을 라우터 타입에서 파생 — BFF에서 리네임되면 컴파일 에러가 난다.
type AuthProcedure = keyof AppRouter['auth'];

const authProcedureUrl = (procedure: AuthProcedure): string => bffUrl(`${TRPC_ENDPOINT}/auth.${procedure}`);

const REFRESH_URL = authProcedureUrl('refresh');

/** 401을 refresh로 자동 복구하지 않을 프로시저 — refresh 자체(재귀 방지) + 로그인/회원가입(401이 정상 응답) */
const NON_REFRESHABLE = ['refresh', 'login', 'signup'] satisfies AuthProcedure[];

function isAuthEndpoint(input: RequestInfo | URL): boolean {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  return NON_REFRESHABLE.some((procedure) => url.includes(`auth.${procedure}`));
}

/** 리프레시가 레이트 리밋(429)에 걸림 — 세션은 살아 있을 수 있으니 로그아웃 처리하지 않는다. */
export class RefreshThrottledError extends Error {
  constructor() {
    super('refresh throttled');
    this.name = 'RefreshThrottledError';
  }
}

// 액세스 만료로 여러 요청이 동시에 401을 맞아도 refresh는 한 번만 나가게 하는 single-flight.
let inflightRefresh: Promise<boolean> | null = null;
/**
 * 액세스 만료 시 refresh(회전)를 한 번만 내보내는 single-flight. tRPC의 fetchWithRefresh와
 * SSE 채널(task-events)이 이 함수를 공유해 refresh 경로가 두 벌로 갈라지지 않게 한다.
 */
export function refreshSession(): Promise<boolean> {
  inflightRefresh ??= fetch(REFRESH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}), // 웹은 리프레시 쿠키로 인증 — body는 비운다
    credentials: 'include',
  })
    .then((res) => {
      // T051-A: 429(리프레시 한도)는 세션이 죽은 게 아니다 — 세션 상실로 처리하지 않게 throw로 구분한다.
      if (res.status === 429) throw new RefreshThrottledError();
      return res.ok;
    })
    .catch((error: unknown) => {
      if (error instanceof RefreshThrottledError) throw error;
      return false;
    })
    .finally(() => {
      inflightRefresh = null;
    });
  return inflightRefresh;
}

/**
 * 액세스 토큰(짧은 JWT)이 만료되면 요청이 401로 돌아온다. 클라이언트에서만,
 * refresh(회전)를 한 번 시도해 새 액세스 쿠키를 받은 뒤 원요청을 재시도한다.
 * SSR은 쿠키를 브라우저로 되돌릴 수 없어 여기서 refresh하지 않고, beforeLoad가
 * 401을 로그인 리다이렉트로 처리한다.
 */
async function fetchWithRefresh(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  onSessionLost: () => void,
): Promise<Response> {
  const res = await fetch(input, { ...init, credentials: 'include' });
  if (res.status !== 401 || typeof window === 'undefined' || isAuthEndpoint(input)) {
    return res;
  }
  let refreshed: boolean;
  try {
    refreshed = await refreshSession();
  } catch (error) {
    // 리프레시 한도(429): 세션 상실이 아니므로 게이트를 비우지 않고 원래 401을 돌려준다
    if (error instanceof RefreshThrottledError) return res;
    throw error;
  }
  if (init?.signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError');
  if (!refreshed) {
    // refresh까지 실패 = 세션이 죽었다. 게이트 캐시를 버려 다음 beforeLoad가
    // 곧바로 로그인 리다이렉트하게 한다 — 폴링 주기를 기다리지 않는다.
    onSessionLost();
    return res;
  }
  return fetch(input, { ...init, credentials: 'include' });
}

export interface TrpcContext {
  rpc: TRPCClient<AppRouter>;
  onSessionLost(listener: () => void): () => void;
}

export function createTrpc(): TrpcContext {
  const sessionLostListeners = new Set<() => void>();
  const dropSessionUser = (): void => {
    for (const listener of sessionLostListeners) listener();
  };
  const rpc = createTRPCClient<AppRouter>({
    links: [
      httpLink({
        url: bffUrl(TRPC_ENDPOINT),
        fetch: (input, init) => fetchWithRefresh(input, init, dropSessionUser),
        headers: () => resolveSsrCookieHeaders(),
      }),
    ],
  });
  return {
    rpc,
    onSessionLost: (listener) => {
      sessionLostListeners.add(listener);
      return () => {
        sessionLostListeners.delete(listener);
      };
    },
  };
}
