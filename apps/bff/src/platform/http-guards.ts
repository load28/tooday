import type { BffConfig } from '@bff/platform/config';
import { errorResponse } from '@bff/platform/http';
import type { Logger, RequestIdVariables } from '@bff/platform/logging';
import { logSecurityEvent } from '@bff/platform/security-events';
import { bodyLimit } from 'hono/body-limit';
import { getCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { secureHeaders } from 'hono/secure-headers';

/**
 * HTTP 경계 방어(T051 B). BFF는 JSON API만 내보내므로 브라우저가 응답을 문서·프레임으로
 * 해석할 여지를 전부 닫는다. HSTS는 TLS 종단이 보장되는 프로덕션에서만.
 */
export function bffSecureHeaders(config: Pick<BffConfig, 'isProduction'>) {
  return secureHeaders({
    xContentTypeOptions: 'nosniff',
    xFrameOptions: 'DENY',
    referrerPolicy: 'no-referrer',
    crossOriginResourcePolicy: 'same-site',
    contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    strictTransportSecurity: config.isProduction ? 'max-age=31536000; includeSubDomains' : false,
  });
}

/** 바디 상한 — 넘으면 413 PAYLOAD_TOO_LARGE. Content-Length가 없으면 스트림을 세며 끊는다. */
export function requestBodyLimit(config: Pick<BffConfig, 'bodyLimitBytes'>) {
  return bodyLimit({
    maxSize: config.bodyLimitBytes,
    onError: (c) => errorResponse({ c, status: 413, code: 'PAYLOAD_TOO_LARGE', message: '요청 본문이 너무 큽니다.' }),
  });
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const origin = new URL(value).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

/**
 * CSRF 방어 — 상태를 바꾸는(안전하지 않은) 요청에 두 겹으로 건다.
 * 1) `Origin` 헤더가 실린 요청(브라우저)은 쿠키 유무와 관계없이 허용 목록 밖이면 403 —
 *    쿠키 없는 login/signup을 남의 사이트가 대신 보내는 로그인 CSRF까지 막는다.
 *    `Origin: null`(샌드박스 iframe 등)도 허용 목록 밖으로 본다.
 * 2) `Origin`이 없는 요청은 인증 쿠키가 실려 있을 때만 Referer의 origin을 요구한다.
 *    쿠키 없이 Bearer만 쓰는 네이티브 요청은 브라우저가 자동으로 싣는 자격증명이 아니므로 면제.
 */
export function cookieOriginGuard(
  config: Pick<
    BffConfig,
    'allowedOrigins' | 'accessCookieName' | 'refreshCookieName' | 'legacyAccessCookieName' | 'legacyRefreshCookieName'
  >,
  log: Logger,
) {
  const allowed = new Set(config.allowedOrigins);
  // 전환기 옛 이름 쿠키도 브라우저가 자동으로 싣는 자격증명이다(T052 B) — CSRF 판단에 함께 넣는다
  const authCookieNames = [
    config.accessCookieName,
    config.refreshCookieName,
    config.legacyAccessCookieName,
    config.legacyRefreshCookieName,
  ].filter((name): name is string => typeof name === 'string' && name !== '');
  return createMiddleware<{ Variables: RequestIdVariables }>(async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();
    const originHeader = c.req.header('Origin');
    let origin: string | null;
    if (originHeader !== undefined && originHeader !== '') {
      origin = originOf(originHeader);
    } else {
      const hasAuthCookie = authCookieNames.some((name) => getCookie(c, name) !== undefined);
      if (!hasAuthCookie) return next();
      origin = originOf(c.req.header('Referer'));
    }
    if (!origin || !allowed.has(origin)) {
      // origin은 URL 파싱을 거친 값만 남긴다(원문 헤더·쿠키는 로그 금지)
      logSecurityEvent(log, 'forbidden_origin', {
        requestId: c.get('requestId'),
        origin,
        method: c.req.method,
        path: c.req.path,
      });
      return errorResponse({ c, status: 403, code: 'FORBIDDEN_ORIGIN', message: '허용되지 않은 출처의 요청입니다.' });
    }
    return next();
  });
}

/**
 * tRPC POST는 application/json만 받는다 — HTML form·text/plain 같은 "단순 요청"(preflight 없음)으로
 * 위조 요청을 보내는 길을 막는다.
 */
export function jsonOnlyPost() {
  return createMiddleware(async (c, next) => {
    if (c.req.method !== 'POST') return next();
    const mediaType = (c.req.header('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase();
    if (mediaType !== 'application/json') {
      return errorResponse({
        c,
        status: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Content-Type은 application/json이어야 합니다.',
      });
    }
    return next();
  });
}
