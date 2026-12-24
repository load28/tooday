import { authProcedureUrl, fetchBff } from '@/app/bff-fetch';
import { discardRefreshKey, pendingRefreshKey } from '@/app/refresh-key';
import { cookiesRenewedAt, markCookiesRenewed, renewCookies } from '@/app/session-cookies';
import { type Backoff, fullJitterDelayMs } from '@/shared/backoff';

// 브라우저에서만 쓰인다. 실행 시 설정을 읽도록 호출 때 만든다.
const refreshUrl = (): string => authProcedureUrl('refresh');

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
