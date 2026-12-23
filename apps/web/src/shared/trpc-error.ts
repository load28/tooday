import type { AppRouter } from '@tooday/bff';
import { APP_ERROR_CODES, type AppErrorCode, isAppErrorCode } from '@tooday/shared';
import { isTRPCClientError } from '@trpc/client';

/** BFF가 DomainError를 tRPC로 매핑해 내려주는 전송 코드 중 화면이 분기하는 것들 */
export const TRPC_ERROR_CODES = {
  conflict: 'CONFLICT',
  unauthorized: 'UNAUTHORIZED',
  forbidden: 'FORBIDDEN',
  unprocessableContent: 'UNPROCESSABLE_CONTENT',
  /** T051-A: 레이트 리밋(429) */
  tooManyRequests: 'TOO_MANY_REQUESTS',
  /** T052 C: 동기화 커서 만료(412) — 스냅샷 재동기화 */
  preconditionFailed: 'PRECONDITION_FAILED',
  /** T052 C: 서버 혼잡(argon2 대기열 초과, 503) */
  serviceUnavailable: 'SERVICE_UNAVAILABLE',
} as const;

export type TrpcErrorCode = (typeof TRPC_ERROR_CODES)[keyof typeof TRPC_ERROR_CODES];

export function hasTrpcErrorCode(error: unknown, code: TrpcErrorCode): boolean {
  return isTRPCClientError<AppRouter>(error) && error.data?.code === code;
}

/** tRPC 응답의 data.appCode (T052 v1.2). 공유 유니온에 없는 값은 무시한다. */
export function appErrorCodeOf(error: unknown): AppErrorCode | undefined {
  if (!isTRPCClientError<AppRouter>(error)) return undefined;
  const appCode = error.data?.appCode;
  return isAppErrorCode(appCode) ? appCode : undefined;
}

export function hasAppErrorCode(error: unknown, code: AppErrorCode): boolean {
  return appErrorCodeOf(error) === code;
}

export const isAccountChanged = (error: unknown): boolean => hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED);
