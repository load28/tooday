import { APP_ERROR_CODES, type AppErrorCode } from '@tooday/shared';

/** 도메인 에러 코드 — 목록의 진실은 packages/shared의 APP_ERROR_CODES (T052 v1.2, data.appCode). */
export const DOMAIN_ERROR_CODES = APP_ERROR_CODES;

export type DomainErrorCode = AppErrorCode;

const DOMAIN_ERROR_MESSAGES: Record<DomainErrorCode, string> = {
  RATE_LIMITED: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  EMAIL_TAKEN: '이미 가입된 이메일입니다.',
  INVALID_CREDENTIALS: '이메일 또는 비밀번호가 올바르지 않습니다.',
  UNAUTHENTICATED: '인증이 필요합니다.',
  REFRESH_SUPERSEDED: '방금 다른 요청이 세션을 갱신했습니다. 잠시 후 다시 시도해 주세요.',
  PROJECT_NOT_FOUND: '프로젝트를 찾을 수 없습니다.',
  TASK_NOT_FOUND: '작업을 찾을 수 없습니다.',
  QUOTA_EXCEEDED: '저장할 수 있는 개수를 넘었습니다.',
  INVALID_PASSWORD: '비밀번호가 올바르지 않습니다.',
  PASSWORD_UNCHANGED: '새 비밀번호가 현재 비밀번호와 같습니다.',
  SERVER_BUSY: '요청이 몰려 잠시 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  PASSWORD_TOO_COMMON: '너무 흔하거나 추측하기 쉬운 비밀번호입니다.',
  SYNC_CURSOR_EXPIRED: '동기화 기준이 만료되었습니다. 전체 데이터를 다시 받아 주세요.',
  ACCOUNT_CHANGED: '다른 계정으로 로그인되어 있습니다.',
};

/** 도메인 에러 코드의 표준 사용자 메시지. 메시지 테이블을 노출하지 않고 코드로만 조회하게 한다. */
export function domainErrorMessage(code: DomainErrorCode): string {
  return DOMAIN_ERROR_MESSAGES[code];
}

/** 도메인 계층(스토어, 라우터)이 던지는 유일한 에러 타입. 전송 계층 매핑은 trpc/init.ts가 담당한다. */
export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string = DOMAIN_ERROR_MESSAGES[code],
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export function findDomainError(error: unknown): DomainError | null {
  if (error instanceof DomainError) return error;
  if (error instanceof Error && error.cause !== undefined) return findDomainError(error.cause);
  return null;
}
