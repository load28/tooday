import { COMMON_PASSWORDS } from '#bff/modules/auth/common-passwords';
import { normalizeEmail } from '#bff/platform/email';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

/** 흔한 비밀번호 상위 10,000개(소문자 비교) 중 하나인가 */
export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.toLowerCase());
}

/** 이메일 로컬파트(@ 앞)와 대소문자 무시하고 같은가 — `alice@x.com`의 `alice` */
export function isEmailLocalPart(password: string, email: string | null | undefined): boolean {
  if (!email) return false;
  const local = normalizeEmail(email).split('@')[0];
  return !!local && password.toLowerCase() === local;
}

/**
 * 가입·비밀번호 변경의 새 비밀번호 정책(T052 A). 로그인에는 쓰지 않는다 — 기존 사용자가 막히면 안 된다.
 * 어긴 경우 422 PASSWORD_TOO_COMMON. 길이는 스키마가 이미 검증한다.
 */
export function assertPasswordAllowed({ password, email }: { password: string; email: string | null | undefined }): void {
  if (isCommonPassword(password) || isEmailLocalPart(password, email)) {
    throw new DomainError(DOMAIN_ERROR_CODES.PASSWORD_TOO_COMMON);
  }
}
