/**
 * 웹(SSR 문서·정적 자산) 보안 헤더 — T051 B. vite.config의 nitro `routeRules`가 모든 경로에 건다.
 * CSP는 하이드레이션 인라인 스크립트 때문에 강제 정책은 프레이밍·플러그인·base 하이재킹만 막고,
 * 리소스 출처 정책은 보고 전용으로 시작한다(강제 전환은 후속).
 */
export interface WebSecurityHeaderOptions {
  isProduction: boolean;
  /** BFF 절대 URL(VITE_BFF_URL). connect-src에 origin만 넣는다. */
  bffUrl: string;
}

function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

export function buildWebSecurityHeaders({ isProduction, bffUrl }: WebSecurityHeaderOptions): Record<string, string> {
  const bffOrigin = originOf(bffUrl);
  const connectSrc = ["'self'", ...(bffOrigin ? [bffOrigin] : [])].join(' ');
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    'Content-Security-Policy-Report-Only': `default-src 'self'; connect-src ${connectSrc}; img-src 'self' data:; style-src 'self' 'unsafe-inline'`,
    ...(isProduction ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
  };
}
