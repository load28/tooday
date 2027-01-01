import { rateLimitIpSubject } from '#bff/platform/client-ip';
import type { RateLimitRuleName } from '#bff/platform/config/limits';
import type { RateLimitFailureMode } from '#bff/platform/rate-limit/ports';

/**
 * 규칙별 Redis 장애 모드(스펙 v1.1). 로그인·가입·리프레시는 막힘이 곧 보안이라 인스턴스 메모리로
 * 대체해 계속 세고, 일반 tRPC는 가용성이 우선이라 허용(fail-open) + warn 로그(1분 1회).
 */
export const RATE_LIMIT_FAILURE_MODES = {
  loginIp: 'memory',
  loginEmailIp: 'memory',
  loginEmail: 'memory',
  signupIp: 'memory',
  refreshIp: 'memory',
  // 재확인 한도는 막힘이 보안이라 Redis 장애 시 메모리로 대체해 계속 센다
  reauthUser: 'memory',
  // 표 발급은 세션을 새로 만드는 길이라 막힘이 보안이다
  webTicketUser: 'memory',
  webSessionIp: 'memory',
  trpcUser: 'open',
  trpcAnon: 'open',
} as const satisfies Record<RateLimitRuleName, RateLimitFailureMode>;

/** 저장소 키 — 규칙별 네임스페이스. subject는 IP·userId·해시된 이메일. */
export function rateLimitKey(rule: RateLimitRuleName, subject: string): string {
  return `${rule}:${subject}`;
}

/**
 * 전역 익명 IP 한도(trpcAnon)에서 뺄 프로시저 — 웹 SSR이 서버 IP 하나로 부르므로,
 * 여기에 걸면 모든 사용자가 함께 막힌다(스펙 v1.1). 세션을 확인하는 프로시저에는 인증 사용자 한도(trpcUser)를 그대로 건다.
 */
export function isExemptFromAnonymousLimit(path: string): boolean {
  return path.startsWith('pub.') || path === 'auth.getCurrentUser';
}

/** (이메일 HMAC, /64 정규화 IP) 쌍 키 — 원문 이메일은 넣지 않는다. */
export function loginEmailIpSubject(emailHash: string, ip: string): string {
  return `${emailHash}:${rateLimitIpSubject(ip)}`;
}
