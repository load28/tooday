import { createMiddleware, createStart } from '@tanstack/react-start';
import { buildWebSecurityHeaders } from '@/app/security-headers';

// SSR 응답(문서·리다이렉트·404·에러 포함) 전체에 보안 헤더를 건다. 정적 자산은 nitro routeRules가 맡는다
// (vite.config) — routeRules 헤더는 Start가 직접 만든 Response(리다이렉트·404)에는 실리지 않아서 둘 다 둔다.
const securityHeaders = buildWebSecurityHeaders({
  isProduction: import.meta.env.PROD,
  bffUrl: import.meta.env.VITE_BFF_URL ?? 'http://localhost:3002',
});

const securityHeadersMiddleware = createMiddleware().server(async ({ next }) => {
  const result = await next();
  for (const [name, value] of Object.entries(securityHeaders)) {
    result.response.headers.set(name, value);
  }
  return result;
});

export const startInstance = createStart(() => ({ requestMiddleware: [securityHeadersMiddleware] }));
