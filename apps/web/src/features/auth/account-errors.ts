import { TRPCClientError } from '@trpc/client';
import type { Messages } from '@/shared/i18n';

/**
 * 계정 보호 명령(T051 D)의 서버 오류를 화면 문구로 바꾼다.
 * BFF 매핑: INVALID_PASSWORD → FORBIDDEN(403), RATE_LIMITED → TOO_MANY_REQUESTS(429),
 * PASSWORD_UNCHANGED → UNPROCESSABLE_CONTENT(422), SERVER_BUSY → SERVICE_UNAVAILABLE(503, T052 C).
 * shared/form.ts의 TRPC_ERROR_CODES는 A 유닛 소유라 여기서 지역적으로만 읽는다.
 */
export function accountErrorMessage(error: unknown, t: Messages): string {
  const code = error instanceof TRPCClientError ? (error.data as { code?: unknown } | undefined)?.code : undefined;
  if (code === 'FORBIDDEN') return t.settings.security.error.invalidPassword;
  if (code === 'TOO_MANY_REQUESTS') return t.settings.security.error.rateLimited;
  if (code === 'UNPROCESSABLE_CONTENT') return t.settings.security.error.passwordUnchanged;
  if (code === 'SERVICE_UNAVAILABLE') return t.settings.security.error.serverBusy;
  return t.settings.security.error.unexpected;
}
