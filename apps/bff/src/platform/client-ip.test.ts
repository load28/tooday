import { describe, expect, it } from 'bun:test';
import { Hono } from 'hono';
import { getClientIp, rateLimitIpSubject, UNKNOWN_CLIENT_IP } from '#bff/platform/client-ip';

const SOCKET_IP = '10.0.0.9';
/** Bun 서버 대역 — getConnInfo가 requestIP로 소켓 주소를 읽는다 */
const bunServerEnv = { requestIP: () => ({ address: SOCKET_IP, family: 'IPv4', port: 1234 }) };

async function resolveIp({ hops, xff, withSocket = true }: { hops: number; xff?: string; withSocket?: boolean }) {
  const app = new Hono().get('/', (c) => c.text(getClientIp(c, { trustedProxyHops: hops })));
  const res = await app.request('/', { headers: xff ? { 'X-Forwarded-For': xff } : {} }, withSocket ? bunServerEnv : undefined);
  return res.text();
}

describe('getClientIp', () => {
  it('hops=0이면 X-Forwarded-For를 무시하고 소켓 주소를 쓴다 (위조 방지)', async () => {
    expect(await resolveIp({ hops: 0, xff: '6.6.6.6' })).toBe(SOCKET_IP);
  });

  it('hops=1이면 오른쪽 첫 번째 값(믿는 프록시가 덧붙인 값)', async () => {
    expect(await resolveIp({ hops: 1, xff: '6.6.6.6, 1.1.1.1' })).toBe('1.1.1.1');
  });

  it('hops=2이면 오른쪽에서 두 번째 값', async () => {
    expect(await resolveIp({ hops: 2, xff: '6.6.6.6, 2.2.2.2, 3.3.3.3' })).toBe('2.2.2.2');
  });

  it('항목이 hops보다 적으면 소켓 주소 — 맨 왼쪽(클라이언트 위조 가능) 값은 절대 쓰지 않는다', async () => {
    expect(await resolveIp({ hops: 2, xff: '6.6.6.6' })).toBe(SOCKET_IP);
    expect(await resolveIp({ hops: 3, xff: '6.6.6.6, 7.7.7.7' })).toBe(SOCKET_IP);
  });

  it('hops>0인데 헤더가 없으면 소켓 주소', async () => {
    expect(await resolveIp({ hops: 1 })).toBe(SOCKET_IP);
  });

  it('소켓 주소를 알 수 없으면(서버 없이 호출) unknown', async () => {
    expect(await resolveIp({ hops: 0, withSocket: false })).toBe(UNKNOWN_CLIENT_IP);
  });
});

describe('rateLimitIpSubject — IPv6 /64 묶음 (T051 v1.4)', () => {
  const prefix = '2001:db8:aaaa:bbbb::/64';

  it('같은 /64의 압축형(::)과 전개형은 같은 키', () => {
    expect(rateLimitIpSubject('2001:db8:aaaa:bbbb:cccc:dddd:eeee:ffff')).toBe(prefix);
    expect(rateLimitIpSubject('2001:db8:aaaa:bbbb::1')).toBe(prefix);
    expect(rateLimitIpSubject('2001:db8:aaaa:bbbb:0:0:0:1')).toBe(prefix);
    expect(rateLimitIpSubject('2001:0db8:aaaa:bbbb::')).toBe(prefix);
    expect(rateLimitIpSubject('[2001:db8:aaaa:bbbb::1]')).toBe(prefix);
  });

  it('다른 /64는 다른 키', () => {
    expect(rateLimitIpSubject('2001:db8:aaaa:cccc::1')).toBe('2001:db8:aaaa:cccc::/64');
    expect(rateLimitIpSubject('2001:db8:aaaa:cccc::1')).not.toBe(rateLimitIpSubject('2001:db8:aaaa:bbbb::1'));
  });

  it('선행 0을 제거하고 가장 긴 0 구간을 ::로 압축한다', () => {
    expect(rateLimitIpSubject('2001:0db8:0000:0000:0000:0000:0000:0001')).toBe('2001:db8::/64');
    expect(rateLimitIpSubject('2001:db8::1')).toBe('2001:db8::/64');
  });

  it('IPv4는 주소 그대로', () => {
    expect(rateLimitIpSubject('192.0.2.1')).toBe('192.0.2.1');
    expect(rateLimitIpSubject('10.0.0.9')).toBe('10.0.0.9');
  });

  it('IPv4-mapped IPv6(::ffff:a.b.c.d, 전개·16진)는 IPv4로 정규화한다', () => {
    expect(rateLimitIpSubject('::ffff:192.0.2.1')).toBe('192.0.2.1');
    expect(rateLimitIpSubject('::FFFF:192.0.2.1')).toBe('192.0.2.1');
    expect(rateLimitIpSubject('0:0:0:0:0:ffff:192.0.2.1')).toBe('192.0.2.1');
    expect(rateLimitIpSubject('::ffff:c000:201')).toBe('192.0.2.1');
    expect(rateLimitIpSubject('::ffff:c000:0201')).toBe('192.0.2.1');
  });

  it('존 식별자(fe80::1%eth0)는 빼고 /64로 묶는다', () => {
    expect(rateLimitIpSubject('fe80::1%eth0')).toBe('fe80::/64');
  });

  it('unknown은 그대로', () => {
    expect(rateLimitIpSubject(UNKNOWN_CLIENT_IP)).toBe(UNKNOWN_CLIENT_IP);
  });
});
