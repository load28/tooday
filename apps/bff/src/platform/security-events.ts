import { acceptRequestId, REQUEST_ID_HEADER } from '@tooday/shared';
import type { Context } from 'hono';
import type { SecretsConfig } from '#bff/platform/config/secrets';
import { normalizeEmail } from '#bff/platform/email';
import type { Logger } from '#bff/platform/logging';

/**
 * 보안 이벤트 구조화 로그(T051 v1.1). 이벤트 이름이 곧 로그 message이고 `category: 'security'`로
 * 일반 로그와 구분한다. 원문 이메일·비밀번호·토큰·쿠키는 절대 필드로 넘기지 않는다.
 *
 * B는 `forbidden_origin`을, A는 `auth_*`·`rate_limited`를 쓴다. 이메일은 `emailHash`(createEmailHasher)로만.
 * D는 계정 보호 이벤트 `auth_password_changed`·`auth_logout_all`·`auth_account_deleted`를 더한다.
 */
export type SecurityEventName =
  | 'forbidden_origin'
  | 'auth_login_failed'
  | 'auth_login_succeeded'
  | 'auth_signup'
  | 'auth_refresh_reuse_detected'
  | 'rate_limited'
  // T051 D — 계정 보호
  | 'auth_password_changed'
  | 'auth_logout_all'
  | 'auth_web_ticket_issued'
  | 'auth_web_session_created'
  | 'auth_web_session_rejected'
  | 'auth_account_deleted'
  | 'auth_sessions_revoked_by_operator'
  | 'auth_all_sessions_revoked_by_operator'
  | 'audit_events_read_by_operator'
  | 'app_login_blocked_by_operator'
  | 'app_login_dropped_by_operator';

export type SessionCutoffEvent = 'auth_logout_all' | 'auth_account_delete_started' | 'auth_sessions_revoked_by_operator';

export type AuditEventName = 'auth_signup' | 'auth_password_changed' | 'auth_account_deleted' | SessionCutoffEvent;

export interface SecurityEventFields {
  requestId?: string;
  ip?: string;
  userId?: string;
  emailHash?: string;
  [extra: string]: string | number | boolean | null | undefined;
}

export function logSecurityEvent(log: Logger, name: SecurityEventName, fields: SecurityEventFields = {}): void {
  // 값이 없는(undefined) 필드는 버린다 — pretty 로그에 `userId=undefined`가 찍히지 않게
  const present = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  log.warn(name, { category: 'security', ...present });
}

// ── T051-A ──

const EMAIL_HASH_DOMAIN = 'tooday:email:v1:';

/**
 * 이메일 식별자 해시 — HMAC-SHA256(서버 시크릿, 정규화 이메일). 평문 sha256과 달리 시크릿 없이는
 * 이메일 사전 대입으로 되돌릴 수 없다. 보안 이벤트의 emailHash와 로그인 이메일 레이트 리밋 키가
 * 같은 값을 써서 서로 대조할 수 있다.
 */
export function createEmailHasher({ emailHashSecret }: Pick<SecretsConfig, 'emailHashSecret'>): (email: string) => string {
  return (email) =>
    new Bun.CryptoHasher('sha256', emailHashSecret).update(`${EMAIL_HASH_DOMAIN}${normalizeEmail(email)}`).digest('hex');
}

/**
 * 로그 상관용 요청 ID. 요청 로거가 `c.set('requestId', …)`로 확정한 값을 우선 쓰고,
 * 없으면(요청 로거를 끈 테스트 등) 형식이 맞는 `X-Request-Id` 헤더만 받는다(로그 주입 방지).
 */
export function requestIdOf(c: Context): string | undefined {
  const fromContext: unknown = c.get('requestId' as never);
  if (typeof fromContext === 'string' && fromContext) return fromContext;
  return acceptRequestId(c.req.header(REQUEST_ID_HEADER));
}
