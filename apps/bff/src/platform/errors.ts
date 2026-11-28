export const DOMAIN_ERROR_CODES = {
  RATE_LIMITED: 'RATE_LIMITED', // T051 A — 레이트 리밋(429)
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  PROJECT_NOT_FOUND: 'PROJECT_NOT_FOUND',
  TASK_NOT_FOUND: 'TASK_NOT_FOUND',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  // --- 계정 보호 (T051 D) ---
  /** 재확인 비밀번호 불일치(비밀번호 변경·계정 삭제) — 세션은 유효하므로 401이 아니라 403 */
  INVALID_PASSWORD: 'INVALID_PASSWORD',
  /** 새 비밀번호가 현재와 같음 — 변경이 아니므로 422 */
  PASSWORD_UNCHANGED: 'PASSWORD_UNCHANGED',
  // --- 자원 고갈·비밀번호 (T052) ---
  /** argon2 해시·검증 대기열이 가득 찼거나 대기가 너무 길다 — 503 + Retry-After */
  SERVER_BUSY: 'SERVER_BUSY',
  /** 흔한 비밀번호 목록에 있거나 이메일 로컬파트와 같다 — 422 (정책 적용은 T052 A) */
  PASSWORD_TOO_COMMON: 'PASSWORD_TOO_COMMON',
  /** 동기화 커서가 정리된 tombstone보다 이르다 — 412, 클라이언트는 스냅샷부터 다시 받는다 */
  SYNC_CURSOR_EXPIRED: 'SYNC_CURSOR_EXPIRED',
} as const;

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[keyof typeof DOMAIN_ERROR_CODES];

const DOMAIN_ERROR_MESSAGES: Record<DomainErrorCode, string> = {
  RATE_LIMITED: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  EMAIL_TAKEN: '이미 가입된 이메일입니다.',
  INVALID_CREDENTIALS: '이메일 또는 비밀번호가 올바르지 않습니다.',
  UNAUTHENTICATED: '인증이 필요합니다.',
  PROJECT_NOT_FOUND: '프로젝트를 찾을 수 없습니다.',
  TASK_NOT_FOUND: '작업을 찾을 수 없습니다.',
  QUOTA_EXCEEDED: '저장할 수 있는 개수를 넘었습니다.',
  INVALID_PASSWORD: '비밀번호가 올바르지 않습니다.',
  PASSWORD_UNCHANGED: '새 비밀번호가 현재 비밀번호와 같습니다.',
  SERVER_BUSY: '요청이 몰려 잠시 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  PASSWORD_TOO_COMMON: '너무 흔하거나 추측하기 쉬운 비밀번호입니다.',
  SYNC_CURSOR_EXPIRED: '동기화 기준이 만료되었습니다. 전체 데이터를 다시 받아 주세요.',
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
