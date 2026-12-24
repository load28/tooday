import type { AppRouter } from '@tooday/bff';
import { isTRPCClientError } from '@trpc/client';

/**
 * T066: 같은 요청을 다시 보내도 결과가 같은(멱등) 쓰기만 재시도한다 — 클라이언트 ID를 실은 생성과 삭제.
 * 네트워크 오류·5xx(Pod 교체, 세션을 확인하지 못한 503)와 세션 갱신이 판단하지 못한 것(T293)만 다시 보낸다. 4xx 응답은 다시 보내도 같다.
 */
export function isRetryableTransportError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return false;
  if (!isTRPCClientError<AppRouter>(error)) return false;
  const status = error.data?.httpStatus;
  // 응답을 받지 못했다(네트워크 오류, 세션 갱신의 429·5xx) 또는 서버·게이트웨이 오류
  return typeof status !== 'number' || status >= 500;
}

export async function retryIdempotent<T>(
  operation: () => Promise<T>,
  { attempts = 3, baseDelayMs = 300, signal }: { attempts?: number; baseDelayMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= attempts || signal?.aborted || !isRetryableTransportError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * 2 ** (attempt - 1)));
    }
  }
}
