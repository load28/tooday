import type { Context } from 'hono';
import { getConnInfo } from 'hono/bun';
import type { BffConfig } from '#bff/platform/config';

/** 소켓 주소를 알 수 없을 때(테스트의 app.request 등)의 대체 키 */
export const UNKNOWN_CLIENT_IP = 'unknown';

function socketAddress(c: Context): string | null {
  try {
    return getConnInfo(c).remote.address ?? null;
  } catch {
    // app.request()처럼 Bun 서버 없이 호출되면 getConnInfo가 던진다
    return null;
  }
}

/**
 * 레이트 리밋용 클라이언트 IP.
 * - trustedProxyHops = 0: 소켓 주소. X-Forwarded-For는 무시한다(위조 가능).
 * - trustedProxyHops = N > 0: X-Forwarded-For의 오른쪽에서 N번째 값(믿는 프록시가 덧붙인 값).
 *   항목이 N개보다 적으면(믿는 프록시를 거치지 않은 요청) 소켓 주소를 쓴다 — 왼쪽 값은 클라이언트가
 *   마음대로 넣을 수 있으므로 절대 쓰지 않는다.
 */
export function getClientIp(c: Context, config: Pick<BffConfig, 'trustedProxyHops'>): string {
  const hops = config.trustedProxyHops;
  if (hops > 0) {
    const forwarded = (c.req.header('x-forwarded-for') ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (forwarded.length >= hops) {
      const candidate = forwarded[forwarded.length - hops];
      if (candidate) return candidate;
    }
  }
  return socketAddress(c) ?? UNKNOWN_CLIENT_IP;
}

/**
 * IP 한도 키(T051 v1.4). 로그의 `ip`는 원문 주소를 남기고, 한도 키만 묶는다.
 * - IPv4: 주소 그대로
 * - IPv4-mapped IPv6(`::ffff:a.b.c.d`, `::ffff:aabb:ccdd`): IPv4로 정규화
 * - IPv6: /64 프리픽스. `2001:db8::1`과 `2001:db8:0:0:0:0:0:1`은 같은 키
 */
export function rateLimitIpSubject(ip: string): string {
  const trimmed = stripZoneAndBrackets(ip);
  if (!trimmed || trimmed === UNKNOWN_CLIENT_IP) return trimmed || UNKNOWN_CLIENT_IP;
  const groups = parseIpv6(trimmed);
  if (groups) {
    if (isIpv4Mapped(groups)) return dottedIpv4(groups[6] ?? 0, groups[7] ?? 0);
    return `${formatIpv6([...groups.slice(0, 4), 0, 0, 0, 0])}/64`;
  }
  if (isIpv4(trimmed)) return trimmed;
  return trimmed;
}

function stripZoneAndBrackets(ip: string): string {
  let value = ip.trim();
  if (value.startsWith('[') && value.includes(']')) {
    value = value.slice(1, value.indexOf(']'));
  }
  const zone = value.indexOf('%');
  return zone >= 0 ? value.slice(0, zone) : value;
}

function isIpv4(value: string): boolean {
  const octets = value.split('.');
  if (octets.length !== 4) return false;
  return octets.every((octet) => {
    if (!/^\d{1,3}$/.test(octet)) return false;
    const n = Number(octet);
    return n <= 255 && String(n) === octet;
  });
}

function parseIpv6(value: string): number[] | null {
  let source = value;
  let ipv4Tail: number[] | null = null;
  const lastColon = source.lastIndexOf(':');
  if (lastColon >= 0) {
    const tail = source.slice(lastColon + 1);
    if (isIpv4(tail)) {
      const [a, b, c, d] = tail.split('.').map(Number) as [number, number, number, number];
      ipv4Tail = [(a << 8) | b, (c << 8) | d];
      source = source.slice(0, lastColon);
    }
  }
  if (source.includes(':::')) return null;
  const parts = source.split('::');
  if (parts.length > 2) return null;
  const parseGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    const out: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
      out.push(Number.parseInt(group, 16));
    }
    return out;
  };
  const head = parseGroups(parts[0] ?? '');
  const tail = parseGroups(parts[1] ?? '');
  if (!head || !tail) return null;
  const rest = ipv4Tail ? [...tail, ...ipv4Tail] : tail;
  if (parts.length === 2) {
    const missing = 8 - head.length - rest.length;
    if (missing < 0) return null;
    return [...head, ...Array<number>(missing).fill(0), ...rest];
  }
  const all = [...head, ...rest];
  return all.length === 8 ? all : null;
}

function isIpv4Mapped(groups: number[]): boolean {
  return groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0xffff;
}

function dottedIpv4(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

/** RFC 5952: 소문자, 선행 0 제거, 가장 긴(같으면 앞쪽) 0 구간을 `::`로 압축 */
function formatIpv6(groups: number[]): string {
  const hex = groups.map((n) => n.toString(16));
  let bestStart = -1;
  let bestLen = 0;
  let index = 0;
  while (index < groups.length) {
    if (groups[index] !== 0) {
      index += 1;
      continue;
    }
    let end = index;
    while (end < groups.length && groups[end] === 0) end += 1;
    if (end - index > bestLen) {
      bestStart = index;
      bestLen = end - index;
    }
    index = end;
  }
  if (bestLen < 2) return hex.join(':');
  return `${hex.slice(0, bestStart).join(':')}::${hex.slice(bestStart + bestLen).join(':')}`;
}
