import { APP_ERROR_CODES } from '@tooday/shared';
import type { Messages } from '@/shared/i18n';
import { appErrorCodeOf, hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/trpc-error';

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
  if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.forbidden)) return t.settings.security.error.invalidPassword;
  if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.tooManyRequests)) return t.settings.security.error.rateLimited;
  if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.unprocessableContent)) return t.settings.security.error.passwordUnchanged;
  if (hasTrpcErrorCode(error, TRPC_ERROR_CODES.serviceUnavailable)) return t.settings.security.error.serverBusy;
  return t.settings.security.error.unexpected;
}
