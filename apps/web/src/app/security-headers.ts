/**
 * 웹(SSR 문서·정적 자산) 보안 헤더.
 * - T051 B: 공통 헤더(nosniff·Referrer·Permissions·HSTS)는 vite.config의 nitro `routeRules`와 start.ts 미들웨어가 건다.
 * - T052 B (v1.4): SSR 문서는 요청마다 새 nonce로 스크립트·리소스 출처 정책을 함께 강제한다(start.ts).
 *   TanStack Router의 `ssr.nonce`가 하이드레이션 인라인·모듈 스크립트에 같은 nonce를 싣는다(router.tsx).
 *   `'unsafe-inline'`은 style에만 허용하고 script에는 쓰지 않는다.
 */
export interface WebSecurityHeaderOptions {
  isProduction: boolean;
}

/**
 * 요청마다 공통인 헤더 — 문서·정적 자산·리다이렉트 모두.
 * CSP는 넣지 않는다: nitro routeRules 헤더가 SSR 문서 응답에서 미들웨어의 같은 이름 헤더를 덮어쓰므로,
 * 여기에 CSP가 있으면 문서의 nonce CSP가 사라진다. CSP는 SSR 응답에만 buildDocumentCsp로 건다
 * (정적 자산은 JS·CSS·이미지뿐이라 문서 CSP가 필요 없다).
 */
export function buildWebSecurityHeaders({ isProduction }: WebSecurityHeaderOptions): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    ...(isProduction ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
  };
}

export function buildDocumentHeaders(options: WebSecurityHeaderOptions): Record<string, string> {
  return { ...buildWebSecurityHeaders(options), 'Cache-Control': 'no-store' };
}

const NONCE_BYTES = 16;
/** base64 16바이트 = 24자(패딩 포함). 헤더 주입을 막으려 이 형태만 받는다. */
const NONCE_PATTERN = /^[A-Za-z0-9+/]{22}==$/;

/** 요청마다 새 CSP nonce — CSPRNG 16바이트를 base64로. */
export function createCspNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  return btoa(String.fromCharCode(...bytes));
}

export function isValidCspNonce(nonce: string): boolean {
  return NONCE_PATTERN.test(nonce);
}

/**
 * BFF 절대 URL에서 CSP `connect-src`에 넣을 origin만 꺼낸다(경로·질의 제거).
 * 파싱 실패·`null` origin·헤더를 깨는 문자가 있으면 넣지 않는다(기본 `'self'`만 남긴다).
 */
export function originOfBffUrl(bffUrl: string): string | null {
  try {
    const origin = new URL(bffUrl).origin;
    if (origin === 'null') return null;
    // origin은 스킴+호스트(+포트)만 — 세미콜론·따옴표·공백이 있으면 지시어 주입으로 본다
    if (/[;'"\\\s]/.test(origin)) return null;
    return origin;
  } catch {
    return null;
  }
}

/**
 * SSR 문서용 강제 CSP (T052 v1.4).
 * `'strict-dynamic'`이라 nonce 붙은 스크립트가 불러오는 청크는 허용되고,
 * 공격자가 주입한 인라인·외부 스크립트는 nonce가 없어 막힌다. `'self'`는 strict-dynamic 미지원 브라우저용 폴백.
 */
export function buildDocumentCsp(nonce: string, bffUrl: string): string {
  if (!isValidCspNonce(nonce)) {
    throw new Error('CSP nonce 형식이 올바르지 않다');
  }
  const bffOrigin = originOfBffUrl(bffUrl);
  const connectSrc = ["'self'", ...(bffOrigin ? [bffOrigin] : [])].join(' ');
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `connect-src ${connectSrc}`,
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
