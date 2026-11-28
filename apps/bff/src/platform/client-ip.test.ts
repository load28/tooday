import { describe, expect, it } from 'bun:test';
import { getClientIp, UNKNOWN_CLIENT_IP } from '@bff/platform/client-ip';
import { Hono } from 'hono';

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
