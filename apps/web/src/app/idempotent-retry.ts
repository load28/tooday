import { TRPCClientError } from '@trpc/client';

/**
 * T066: 같은 요청을 다시 보내도 결과가 같은(멱등) 쓰기만 재시도한다 — 클라이언트 ID를 실은 생성 요청.
 * 롤링 배포 중 Pod 교체로 생기는 네트워크 오류·5xx(502·503)만 다시 보낸다. 4xx는 다시 보내도 같다.
 */
export function isRetryableTransportError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return false;
  if (!(error instanceof TRPCClientError)) return false;
  const status: unknown = (error.data as { httpStatus?: unknown } | undefined)?.httpStatus;
  // 응답을 받지 못했다(네트워크 오류) 또는 서버·게이트웨이 오류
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
