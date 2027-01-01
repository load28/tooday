import { ACCOUNT_PARAM, accountTag } from '@tooday/shared';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';

export function readAuthCookie({ c, cookieName }: { c: Context; cookieName: string }): string | null {
  return getCookie(c, cookieName) ?? null;
}

/**
 * 액세스 토큰(JWT) 추출 — Authorization: Bearer 헤더 우선(네이티브/웹뷰 브릿지),
 * 없으면 httpOnly 액세스 쿠키(웹).
 */
export type AccessCredential = { token: string; source: 'bearer' | 'cookie' } | null;

export function readAccessCredential({ c, cookieName }: { c: Context; cookieName: string }): AccessCredential {
  const authorization = c.req.header('Authorization');
  if (authorization) {
    const [scheme, token] = authorization.split(/\s+/);
    if (scheme?.toLowerCase() === 'bearer' && token) return { token, source: 'bearer' };
  }
  const token = readAuthCookie({ c, cookieName });
  return token === null ? null : { token, source: 'cookie' };
}

export function extractAccessToken({ c, cookieName }: { c: Context; cookieName: string }): string | null {
  return readAccessCredential({ c, cookieName })?.token ?? null;
}

export function isMeantForAnotherAccount({ c, userId }: { c: Context; userId: string }): boolean {
  const meantFor = c.req.query(ACCOUNT_PARAM);
  return meantFor !== undefined && meantFor !== accountTag(userId);
}
