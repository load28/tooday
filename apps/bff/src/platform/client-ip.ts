import type { BffConfig } from '@bff/platform/config';
import type { Context } from 'hono';
import { getConnInfo } from 'hono/bun';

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
