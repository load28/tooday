import { describe, expect, it } from 'vitest';
import {
  buildDocumentCsp,
  buildDocumentHeaders,
  buildWebSecurityHeaders,
  createCspNonce,
  isValidCspNonce,
  originOfBffUrl,
} from './security-headers';

describe('buildWebSecurityHeaders', () => {
  it('공통 헤더를 걸고 개발에서는 HSTS를 안 붙인다', () => {
    const headers = buildWebSecurityHeaders({ isProduction: false });
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['Permissions-Policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(headers).not.toHaveProperty('Strict-Transport-Security');
  });

  it('프로덕션은 HSTS를 붙인다', () => {
    expect(buildWebSecurityHeaders({ isProduction: true })['Strict-Transport-Security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('공통 헤더에는 CSP가 없다 — routeRules가 문서의 nonce CSP를 덮어쓰지 않게 (T052 B)', () => {
    for (const isProduction of [true, false]) {
      const headers = buildWebSecurityHeaders({ isProduction });
      expect(headers).not.toHaveProperty('Content-Security-Policy');
      expect(headers).not.toHaveProperty('Content-Security-Policy-Report-Only');
    }
  });
});

describe('buildDocumentHeaders (T325)', () => {
  it.each([true, false])(
    '공통 헤더에 저장 금지만 더하고, 정적 자산과 함께 쓰는 공통 헤더에는 넣지 않는다: 프로덕션 %s',
    (isProduction) => {
      const common = buildWebSecurityHeaders({ isProduction });
      expect(buildDocumentHeaders({ isProduction })).toEqual({ ...common, 'Cache-Control': 'no-store' });
      expect(common).not.toHaveProperty('Cache-Control');
    },
  );
});

describe('CSP nonce·문서 정책 (T052 B v1.4)', () => {
  const BFF = 'https://api.tooday.app';

  function expectedCsp(nonce: string, connectSrc: string) {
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

  it('요청마다 16바이트 base64 nonce를 새로 만든다', () => {
    const nonces = new Set(Array.from({ length: 50 }, () => createCspNonce()));
    expect(nonces.size).toBe(50);
    for (const nonce of nonces) {
      expect(nonce).toHaveLength(24);
      expect(isValidCspNonce(nonce)).toBe(true);
      expect(atob(nonce)).toHaveLength(16);
    }
  });

  it('두 요청의 문서 CSP는 nonce만 다르고 나머지 지시어는 같다', () => {
    const a = createCspNonce();
    const b = createCspNonce();
    expect(a).not.toBe(b);
    expect(buildDocumentCsp(a, BFF)).toBe(expectedCsp(a, `'self' ${BFF}`));
    expect(buildDocumentCsp(b, BFF)).toBe(expectedCsp(b, `'self' ${BFF}`));
  });

  it('전체 지시어를 강제하고, style에만 unsafe-inline이 있으며 script에는 없다', () => {
    const nonce = createCspNonce();
    const csp = buildDocumentCsp(nonce, BFF);
    expect(csp).toBe(expectedCsp(nonce, `'self' ${BFF}`));
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toContain('Content-Security-Policy-Report-Only');
  });

  it('BFF URL은 origin만 넣고 경로·질의는 버린다', () => {
    expect(originOfBffUrl('https://api.tooday.app/v1/trpc?x=1')).toBe('https://api.tooday.app');
    expect(originOfBffUrl('http://localhost:3002/')).toBe('http://localhost:3002');
    const nonce = createCspNonce();
    expect(buildDocumentCsp(nonce, 'https://api.tooday.app/v1/')).toBe(expectedCsp(nonce, `'self' https://api.tooday.app`));
  });

  it.each([
    ['빈 값', ''],
    ['상대 경로', '/trpc'],
    ['파싱 불가', 'not a url'],
    ['헤더 주입', "https://evil.example; script-src 'unsafe-inline'"],
    ['javascript', 'javascript:alert(1)'],
  ])('BFF URL이 %s이면 connect-src는 self만 쓰고 원문을 넣지 않는다', (_label, url) => {
    expect(originOfBffUrl(url)).toBeNull();
    const nonce = createCspNonce();
    const csp = buildDocumentCsp(nonce, url);
    expect(csp).toBe(expectedCsp(nonce, "'self'"));
    expect(csp).not.toContain('unsafe-eval');
    if (url.length > 0 && !url.startsWith('/')) expect(csp).not.toContain(url);
  });

  it.each([
    ['빈 값', ''],
    ['헤더 주입', "AAAAAAAAAAAAAAAAAAAAAA==; script-src 'unsafe-inline'"],
    ['따옴표', "AAAAAAAAAAAAAAAAAAAAA'=="],
    ['길이 다름', 'AAAA'],
  ])('형식이 아닌 nonce(%s)는 거부한다', (_label, nonce) => {
    expect(isValidCspNonce(nonce)).toBe(false);
    expect(() => buildDocumentCsp(nonce, BFF)).toThrow();
  });
});
