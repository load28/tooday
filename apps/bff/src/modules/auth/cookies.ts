import { serialize } from 'hono/utils/cookie';
import type { BffConfig } from '#bff/platform/config';

const BASE_ATTRIBUTES = {
  httpOnly: true,
  sameSite: 'Lax',
  path: '/',
} as const;

function serializeAuthCookie({
  name,
  value,
  config,
  maxAgeMs,
}: {
  name: string;
  value: string;
  config: BffConfig;
  maxAgeMs: number;
}): string {
  return serialize(name, value, {
    ...BASE_ATTRIBUTES,
    secure: config.cookieSecure,
    maxAge: Math.floor(maxAgeMs / 1000),
  });
}

/** 액세스 쿠키 — 짧다(액세스 TTL). 매 요청 인증에 쓰인다. */
export function serializeAccessCookie({ config, token }: { config: BffConfig; token: string }): string {
  return serializeAuthCookie({ name: config.accessCookieName, value: token, config, maxAgeMs: config.accessTtlMs });
}

/** 리프레시 쿠키 — 길다(absolute 하드캡까지). idle 만료는 서버가 판단한다. */
export function serializeRefreshCookie({ config, token }: { config: BffConfig; token: string }): string {
  return serializeAuthCookie({ name: config.refreshCookieName, value: token, config, maxAgeMs: config.refreshAbsoluteTtlMs });
}

/** 삭제 쿠키도 설정 때와 같은 속성(httpOnly·Secure·SameSite·Path)으로 내려야 브라우저가 같은 쿠키로 보고 지운다. */
function serializeRemoval(name: string, config: BffConfig): string {
  return serialize(name, '', { ...BASE_ATTRIBUTES, secure: config.cookieSecure, maxAge: 0 });
}

/** 전환기 옛 이름(T052 B) — 개발·테스트 설정처럼 없으면 빈 배열. */
export function legacyAuthCookieNames(config: Pick<BffConfig, 'legacyAccessCookieName' | 'legacyRefreshCookieName'>): string[] {
  return [config.legacyAccessCookieName, config.legacyRefreshCookieName].filter(
    (name): name is string => typeof name === 'string' && name !== '',
  );
}

/**
 * 옛 이름 쿠키 제거 — 옛 쿠키도 같은 속성(httpOnly·Secure·SameSite=Lax·Path=/)으로 내려갔으므로
 * 같은 속성으로 Max-Age=0을 내려야 브라우저가 지운다.
 */
export function serializeLegacyAuthCookieRemovals(config: BffConfig): string[] {
  return legacyAuthCookieNames(config).map((name) => serializeRemoval(name, config));
}

/** 로그아웃 — 액세스·리프레시 쿠키를 함께 지운다. 전환기 옛 이름 쿠키도 같이 지운다. */
export function serializeAuthCookieRemovals(config: BffConfig): string[] {
  return [
    serializeRemoval(config.accessCookieName, config),
    serializeRemoval(config.refreshCookieName, config),
    ...serializeLegacyAuthCookieRemovals(config),
  ];
}
