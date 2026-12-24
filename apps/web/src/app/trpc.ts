import { createIsomorphicFn } from '@tanstack/react-start';
import type { AppRouter } from '@tooday/bff';
import { ACCOUNT_PARAM, APP_ERROR_CODES, accountTag, TRPC_ENDPOINT } from '@tooday/shared';
import { createTRPCClient, httpLink, type TRPCClient, type TRPCLink } from '@trpc/client';
import { tap } from '@trpc/server/observable';
import { discardRefreshKey, pendingRefreshKey } from '@/app/refresh-key';
import { responseFreeErrors } from '@/app/response-free-errors';
import { requestBffUrl } from '@/app/runtime-config';
import {
  type AuthProcedure,
  COOKIE_EFFECT,
  cookiesRenewedAt,
  markCookiesRenewed,
  renewCookies,
  replaceCookies,
} from '@/app/session-cookies';
import { type Backoff, fullJitterDelayMs } from '@/shared/backoff';
import { hasAppErrorCode } from '@/shared/trpc-error';

/**
 * BFF 절대 URL 조립의 단일 소유자 — base URL 배선이 이 모듈 밖으로 새지 않게 한다.
 * T058: 주소는 실행 시 설정에서 읽는다(서버는 내부 주소, 브라우저는 공개 주소).
 */
function bffUrl(path: string): string {
  return `${requestBffUrl()}${path}`;
}

export function accountUrl(path: string, userId: string): string {
  return `${bffUrl(path)}?${new URLSearchParams({ [ACCOUNT_PARAM]: accountTag(userId) })}`;
}

// T058: SSR이 BFF로 넘기는 요청 헤더. 쿠키 외에 상관관계 ID와 클라이언트 IP 경로를 넘긴다.
// X-Forwarded-For는 웹이 받은 값 그대로 넘긴다 — 맨 오른쪽은 로드밸런서가 붙인 실제 클라이언트 IP라,
// BFF(신뢰 홉 1)가 SSR 요청도 사용자 IP로 레이트 리밋한다. 넘기지 않으면 모든 익명 SSR이 웹 Pod IP 하나로 묶인다.
const FORWARDED_SSR_HEADERS = ['cookie', 'x-forwarded-for', 'x-request-id', 'x-amzn-trace-id'] as const;

// SSR에서만 브라우저가 보낸 세션 쿠키를 BFF로 전달한다.
// 서버 전용 모듈은 server 브랜치에서만 로드 — 클라이언트 번들에서는 컴파일 시 제거된다.
const resolveSsrCookieHeaders = createIsomorphicFn()
  .client((): Record<string, string> => ({}))
  .server(async (): Promise<Record<string, string>> => {
    const { getRequestHeader } = await import('@tanstack/react-start/server');
    const headers: Record<string, string> = {};
    for (const name of FORWARDED_SSR_HEADERS) {
      const value = getRequestHeader(name);
      if (value) headers[name] = value;
    }
    return headers;
  });

const authProcedureUrl = (procedure: AuthProcedure): string => bffUrl(`${TRPC_ENDPOINT}/auth.${procedure}`);

// 브라우저에서만 쓰인다. 실행 시 설정을 읽도록 호출 때 만든다.
const refreshUrl = (): string => authProcedureUrl('refresh');

/** 401을 refresh로 자동 복구하지 않을 프로시저 — refresh 자체(재귀 방지) + 로그인/회원가입(401이 정상 응답) */
const NON_REFRESHABLE: ReadonlySet<AuthProcedure | undefined> = new Set(['refresh', 'login', 'signup']);

const isAuthProcedure = (name: string): name is AuthProcedure => Object.hasOwn(COOKIE_EFFECT, name);

function authProcedureOf(input: RequestInfo | URL): AuthProcedure | undefined {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const [path = ''] = url.split('?', 1);
  const [router, name = ''] = path.slice(path.lastIndexOf('/') + 1).split('.');
  return router === 'auth' && isAuthProcedure(name) ? name : undefined;
}

/** 리프레시가 레이트 리밋(429)에 걸림 — 세션은 살아 있을 수 있으니 로그아웃 처리하지 않는다. */
export class RefreshThrottledError extends Error {
  constructor() {
    super('refresh throttled');
    this.name = 'RefreshThrottledError';
  }
}

/**
 * T065: 리프레시를 판단할 수 없음(BFF 5xx·네트워크 오류·끝내 409). 세션이 죽었다는 뜻이 아니다 —
 * Redis·DB 장애나 배포 중 순간 오류로 모든 사용자를 로그인 화면으로 보내지 않게 세션 상실과 구분한다.
 */
export class RefreshUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('refresh unavailable', options);
    this.name = 'RefreshUnavailableError';
  }
}

export const BFF_REQUEST_TIMEOUT_MS = 30_000;

function fetchBff(input: RequestInfo | URL, init: RequestInit = {}, ...stops: AbortSignal[]): Promise<Response> {
  const deadline = AbortSignal.timeout(BFF_REQUEST_TIMEOUT_MS);
  const signal = AbortSignal.any([...(init.signal ? [init.signal] : []), deadline, ...stops]);
  return fetch(input, { ...init, credentials: 'include', signal });
}

function sendBff(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const procedure = authProcedureOf(input);
  const effect = procedure ? COOKIE_EFFECT[procedure] : 'kept';
  if (effect === 'kept') return fetchBff(input, init);
  return replaceCookies(async (taken) => {
    const res = await fetchBff(input, init, taken);
    if (res.ok && effect === 'renewed') markCookiesRenewed();
    return res;
  });
}

const SUPERSEDED_RETRY: Backoff & { withinMs: number } = { baseMs: 200, capMs: 2_000, withinMs: 5_000 };

async function postRefresh(taken: AbortSignal): Promise<Response> {
  try {
    return await fetchBff(
      refreshUrl(),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshKey: pendingRefreshKey() }), // 웹은 리프레시 쿠키로 인증 — 토큰은 싣지 않는다
      },
      taken,
    );
  } catch (error) {
    throw new RefreshUnavailableError({ cause: error });
  }
}

function settleRefresh(res: Response, requestedAt: number): boolean {
  // T051-A: 429(리프레시 한도)는 세션이 죽은 게 아니다 — 세션 상실로 처리하지 않게 throw로 구분한다.
  if (res.status === 429) throw new RefreshThrottledError();
  // T065: 5xx도 세션 상실이 아니다. 401·403 같은 인증 거절만 세션 상실이다.
  if (res.status >= 500) throw new RefreshUnavailableError();
  if (res.ok || res.status === 401) discardRefreshKey();
  if (res.ok) {
    markCookiesRenewed();
    return true;
  }
  // 거절됐지만 그 사이 다른 탭이 로그인이나 갱신을 마쳤다 — 쿠키는 이미 새것이다.
  return cookiesRenewedAt() >= requestedAt;
}

async function renewUntilSettled({ requestedAt, taken }: { requestedAt: number; taken: AbortSignal }): Promise<boolean> {
  let giveUpAt = Number.POSITIVE_INFINITY;
  for (let superseded = 0; cookiesRenewedAt() < requestedAt; superseded += 1) {
    const res = await postRefresh(taken);
    if (res.status !== 409) return settleRefresh(res, requestedAt);
    if (superseded === 0) giveUpAt = performance.now() + SUPERSEDED_RETRY.withinMs;
    if (performance.now() >= giveUpAt) throw new RefreshUnavailableError();
    await new Promise((resolve) => setTimeout(resolve, fullJitterDelayMs(superseded, SUPERSEDED_RETRY)));
  }
  return true;
}

// 액세스 만료로 여러 요청이 동시에 401을 맞아도 refresh는 한 번만 나가게 하는 single-flight.
let inflightRefresh: Promise<boolean> | null = null;

/**
 * 액세스 만료 시 refresh(회전)를 한 번만 내보내는 single-flight. tRPC의 fetchWithRefresh와
 * SSE 채널(task-events)이 이 함수를 공유해 refresh 경로가 두 벌로 갈라지지 않게 한다.
 *
 * T063: 탭 사이에서도 하나만 보낸다. 쿠키는 탭이 공유하므로, 잠금을 기다리는 사이 다른 탭이 갱신하거나 로그인했다면
 * 다시 보내지 않고 성공으로 본다. 같은 리프레시 토큰을 두 탭이 거의 동시에 보내면 늦은 쪽이 재사용으로
 * 오인돼 세션이 폐기될 수 있다(서버는 짧은 유예로 막지만 회전 자체는 거절한다).
 */
export function refreshSession(): Promise<boolean> {
  const requestedAt = Date.now();
  inflightRefresh ??= renewCookies((taken) => renewUntilSettled({ requestedAt, taken }))
    .catch((error: unknown) => {
      if (error instanceof RefreshThrottledError || error instanceof RefreshUnavailableError) throw error;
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
