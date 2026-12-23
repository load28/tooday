/**
 * BFF DomainError 코드 — tRPC 응답의 `data.appCode`로 실린다 (T052 v1.2).
 * 웹은 HTTP 상태가 아니라 이 코드로 문구를 고른다. 프로덕션 500에는 싣지 않는다.
 */
export const APP_ERROR_CODES = {
  RATE_LIMITED: 'RATE_LIMITED',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  PROJECT_NOT_FOUND: 'PROJECT_NOT_FOUND',
  TASK_NOT_FOUND: 'TASK_NOT_FOUND',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  INVALID_PASSWORD: 'INVALID_PASSWORD',
  PASSWORD_UNCHANGED: 'PASSWORD_UNCHANGED',
  SERVER_BUSY: 'SERVER_BUSY',
  PASSWORD_TOO_COMMON: 'PASSWORD_TOO_COMMON',
  SYNC_CURSOR_EXPIRED: 'SYNC_CURSOR_EXPIRED',
  ACCOUNT_CHANGED: 'ACCOUNT_CHANGED',
} as const;

export type AppErrorCode = (typeof APP_ERROR_CODES)[keyof typeof APP_ERROR_CODES];

const APP_ERROR_CODE_SET = new Set<string>(Object.values(APP_ERROR_CODES));

export function isAppErrorCode(value: unknown): value is AppErrorCode {
  return typeof value === 'string' && APP_ERROR_CODE_SET.has(value);
}
