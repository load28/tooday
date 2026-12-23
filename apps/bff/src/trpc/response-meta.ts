import { DOMAIN_ERROR_CODES, findDomainError } from '#bff/platform/errors';
import type { ResponseMetaInput } from '#bff/trpc/cache';
import { trpcResponseMeta } from '#bff/trpc/cache';

/** SERVER_BUSY(503)의 Retry-After(초) — argon2 대기열은 수백 ms 단위로(T052 C), 한 사용자의 쓰기·조회 차례는 수십 ms 단위로(T284·T289) 빠지고, 세션 확인(T293)은 저장소가 돌아오면 된다 */
export const SERVER_BUSY_RETRY_AFTER_SECONDS = 1;

/**
 * tRPC 응답 메타 — 캐시 정책(trpc/cache)에 더해, 에러 중 SERVER_BUSY가 있으면 `Retry-After`를 싣는다.
 * DomainError → HTTP 상태 매핑(init.ts)과 짝을 이루는 헤더 매핑 지점이다.
 */
export function bffResponseMeta(input: ResponseMetaInput) {
  const meta = trpcResponseMeta(input);
  const busy = input.errors.some((error) => findDomainError(error)?.code === DOMAIN_ERROR_CODES.SERVER_BUSY);
  if (!busy) return meta;
  return { headers: { ...meta.headers, 'retry-after': String(SERVER_BUSY_RETRY_AFTER_SECONDS) } };
}
