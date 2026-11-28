import type { Logger } from '@bff/platform/logging';

/**
 * 보안 이벤트 구조화 로그(T051 v1.1). 이벤트 이름이 곧 로그 message이고 `category: 'security'`로
 * 일반 로그와 구분한다. 원문 이메일·비밀번호·토큰·쿠키는 절대 필드로 넘기지 않는다.
 *
 * B는 `forbidden_origin`만 쓴다. A가 `auth_*`·`rate_limited`를 이 유니온과 필드에 추가한다
 * (A가 먼저 같은 모듈을 만들었다면 통합 때 A 쪽 정의로 합친다).
 */
export type SecurityEventName = 'forbidden_origin';

export interface SecurityEventFields {
  requestId?: string;
  ip?: string;
  userId?: string;
  emailHash?: string;
  [extra: string]: string | number | boolean | null | undefined;
}

export function logSecurityEvent(log: Logger, name: SecurityEventName, fields: SecurityEventFields = {}): void {
  log.warn(name, { category: 'security', ...fields });
}
