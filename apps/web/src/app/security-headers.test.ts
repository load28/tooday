import { describe, expect, it } from 'vitest';
import { buildDocumentCsp, buildWebSecurityHeaders, createCspNonce, isValidCspNonce } from './security-headers';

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

describe('CSP nonce (T052 B)', () => {
  it('요청마다 16바이트 base64 nonce를 새로 만든다', () => {
    const nonces = new Set(Array.from({ length: 50 }, () => createCspNonce()));
    expect(nonces.size).toBe(50);
    for (const nonce of nonces) {
      expect(nonce).toHaveLength(24);
      expect(isValidCspNonce(nonce)).toBe(true);
      expect(atob(nonce)).toHaveLength(16);
    }
  });

  it('문서 CSP는 nonce + strict-dynamic을 강제하고 unsafe-inline·unsafe-eval이 없다', () => {
    const nonce = createCspNonce();
    const csp = buildDocumentCsp(nonce);
    expect(csp).toBe(
      `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
    );
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
  });

  it.each([
    ['빈 값', ''],
    ['헤더 주입', "AAAAAAAAAAAAAAAAAAAAAA==; script-src 'unsafe-inline'"],
    ['따옴표', "AAAAAAAAAAAAAAAAAAAAA'=="],
    ['길이 다름', 'AAAA'],
  ])('형식이 아닌 nonce(%s)는 거부한다', (_label, nonce) => {
    expect(isValidCspNonce(nonce)).toBe(false);
    expect(() => buildDocumentCsp(nonce)).toThrow();
  });
});
