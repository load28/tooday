import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';

/**
 * 인증 쿠키 읽기 — 새 이름(`__Host-…`)을 먼저 보고, 없으면 전환기 옛 이름을 읽는다(T052 B).
 * 둘 다 있으면 새 이름이 이긴다. 옛 이름은 응답에서 제거되므로 한 번 갱신되면 더는 실리지 않는다.
 */
export function readAuthCookie({
  c,
  cookieName,
  legacyCookieName,
}: {
  c: Context;
  cookieName: string;
  legacyCookieName?: string | null;
}): string | null {
  const current = getCookie(c, cookieName);
  if (current !== undefined) return current;
  if (!legacyCookieName) return null;
  return getCookie(c, legacyCookieName) ?? null;
}

/**
 * 액세스 토큰(JWT) 추출 — Authorization: Bearer 헤더 우선(네이티브/웹뷰 브릿지),
 * 없으면 httpOnly 액세스 쿠키(웹, 새 이름 → 옛 이름 순).
 */
export function extractAccessToken({
  c,
  cookieName,
  legacyCookieName,
}: {
  c: Context;
  cookieName: string;
  legacyCookieName?: string | null;
}): string | null {
  const authorization = c.req.header('Authorization');
  if (authorization) {
    const [scheme, token] = authorization.split(/\s+/);
    if (scheme?.toLowerCase() === 'bearer' && token) return token;
  }
  return readAuthCookie({ c, cookieName, legacyCookieName });
}
