import { APP_ERROR_CODES } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import { appErrorCodeOf, hasAppErrorCode, hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/form';
import type { Messages } from '@/shared/i18n';

/**
 * 계정 보호 명령의 서버 오류를 화면 문구로 바꾼다 (T051 D, T052 v1.2).
 * 같은 tRPC 코드(422)가 여러 도메인 코드로 쓰이므로 HTTP 상태가 아니라 data.appCode로 고른다.
 * appCode가 없는 옛 응답은 tRPC 코드로 폴백한다(422는 PASSWORD_UNCHANGED로 본다).
 */
export function accountErrorMessage(error: unknown, t: Messages): string {
  const appCode = appErrorCodeOf(error);
  if (appCode === APP_ERROR_CODES.INVALID_PASSWORD) return t.settings.security.error.invalidPassword;
  if (appCode === APP_ERROR_CODES.RATE_LIMITED) return t.settings.security.error.rateLimited;
  if (appCode === APP_ERROR_CODES.PASSWORD_UNCHANGED) return t.settings.security.error.passwordUnchanged;
  if (appCode === APP_ERROR_CODES.PASSWORD_TOO_COMMON) return t.settings.security.error.passwordTooCommon;
  if (appCode === APP_ERROR_CODES.SERVER_BUSY) return t.settings.security.error.serverBusy;
  const code = error instanceof TRPCClientError ? (error.data as { code?: unknown } | undefined)?.code : undefined;
  if (code === 'FORBIDDEN') return t.settings.security.error.invalidPassword;
  if (code === 'TOO_MANY_REQUESTS') return t.settings.security.error.rateLimited;
  if (code === 'UNPROCESSABLE_CONTENT') return t.settings.security.error.passwordUnchanged;
  if (code === 'SERVICE_UNAVAILABLE') return t.settings.security.error.serverBusy;
  return t.settings.security.error.unexpected;
}

/**
 * 로그인·가입 폼이 공통으로 폼 레벨 문구로 보여 주는 서버 오류 (T073).
 * 필드에 귀속되는 화면별 오류(INVALID_CREDENTIALS, EMAIL_TAKEN 등)를 각 화면이 먼저 거른 뒤 호출한다.
 * appCode가 없는 옛 응답은 tRPC 코드로 폴백하고, 나머지는 모두 알 수 없는 오류로 본다.
 */
export function authFormErrorMessage(error: unknown, t: Messages): string {
  if (hasAppErrorCode(error, APP_ERROR_CODES.RATE_LIMITED) || hasTrpcErrorCode(error, TRPC_ERROR_CODES.tooManyRequests)) {
    return t.auth.rateLimited;
  }
  if (hasAppErrorCode(error, APP_ERROR_CODES.SERVER_BUSY) || hasTrpcErrorCode(error, TRPC_ERROR_CODES.serviceUnavailable)) {
    return t.auth.serverBusy;
  }
  return t.common.error.unexpected;
}
