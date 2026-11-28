import { describe, expect, it } from 'vitest';
import { buildWebSecurityHeaders } from './security-headers';

describe('buildWebSecurityHeaders', () => {
  it('기본 보안 헤더와 강제/보고 전용 CSP를 만든다', () => {
    const headers = buildWebSecurityHeaders({ isProduction: false, bffUrl: 'http://localhost:3002' });
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(headers['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['Permissions-Policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(headers['Content-Security-Policy']).toBe("frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
    expect(headers['Content-Security-Policy-Report-Only']).toBe(
      "default-src 'self'; connect-src 'self' http://localhost:3002; img-src 'self' data:; style-src 'self' 'unsafe-inline'",
    );
  });

  it('HSTS는 프로덕션에서만', () => {
    expect(buildWebSecurityHeaders({ isProduction: false, bffUrl: 'http://localhost:3002' })).not.toHaveProperty(
      'Strict-Transport-Security',
    );
    expect(buildWebSecurityHeaders({ isProduction: true, bffUrl: 'https://api.tooday.app' })['Strict-Transport-Security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
  });

  it('BFF URL은 경로를 버리고 origin만 connect-src에 넣는다', () => {
    const headers = buildWebSecurityHeaders({ isProduction: true, bffUrl: 'https://api.tooday.app/v1/' });
    expect(headers['Content-Security-Policy-Report-Only']).toContain("connect-src 'self' https://api.tooday.app;");
  });

  it('BFF URL이 잘못되면 self만 남긴다(헤더 주입 방지)', () => {
    const headers = buildWebSecurityHeaders({ isProduction: true, bffUrl: "x; script-src 'unsafe-eval'" });
    expect(headers['Content-Security-Policy-Report-Only']).toContain("connect-src 'self';");
    expect(headers['Content-Security-Policy-Report-Only']).not.toContain('unsafe-eval');
  });
});
