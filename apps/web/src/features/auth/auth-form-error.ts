import { APP_ERROR_CODES } from '@tooday/shared';
import { formError } from '@/shared/form';
import type { Messages } from '@/shared/i18n';
import { hasAppErrorCode, hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/trpc-error';

export function authFormError(error: unknown, t: Messages) {
  if (hasAppErrorCode(error, APP_ERROR_CODES.RATE_LIMITED) || hasTrpcErrorCode(error, TRPC_ERROR_CODES.tooManyRequests)) {
    return formError(t.auth.rateLimited);
  }
  if (hasAppErrorCode(error, APP_ERROR_CODES.SERVER_BUSY) || hasTrpcErrorCode(error, TRPC_ERROR_CODES.serviceUnavailable)) {
    return formError(t.auth.serverBusy);
  }
  return formError(t.common.error.unexpected);
}
