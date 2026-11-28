import { createMiddleware, createStart } from '@tanstack/react-start';
import { buildDocumentCsp, buildWebSecurityHeaders, createCspNonce } from '@/app/security-headers';

// SSR 응답(문서·리다이렉트·404·에러 포함) 전체에 보안 헤더를 건다. 정적 자산은 nitro routeRules가 맡는다
// (vite.config) — routeRules 헤더는 Start가 직접 만든 Response(리다이렉트·404)에는 실리지 않아서 둘 다 둔다.
const securityHeaders = buildWebSecurityHeaders({ isProduction: import.meta.env.PROD });
const bffUrl = import.meta.env.VITE_BFF_URL ?? 'http://localhost:3002';

// T052 B: 요청마다 새 nonce를 만들어 컨텍스트로 넘기고(router.tsx가 `ssr.nonce`로 읽는다),
// 같은 nonce로 강제 CSP(스크립트+리소스 출처)를 건다. report-only 헤더는 없다.
const securityHeadersMiddleware = createMiddleware().server(async ({ next }) => {
  const cspNonce = createCspNonce();
  const result = await next({ context: { cspNonce } });
  for (const [name, value] of Object.entries(securityHeaders)) {
    result.response.headers.set(name, value);
  }
  result.response.headers.set('Content-Security-Policy', buildDocumentCsp(cspNonce, bffUrl));
  return result;
});

export const startInstance = createStart(() => ({ requestMiddleware: [securityHeadersMiddleware] }));
