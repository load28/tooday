import { describe, expect, it } from 'bun:test';
import { REQUEST_ID_HEADER } from '@tooday/shared';
import { Hono } from 'hono';
import type { RequestIdVariables } from '#bff/platform/logging';
import { createEmailHasher, logSecurityEvent, requestIdOf } from '#bff/platform/security-events';

describe('logSecurityEvent', () => {
  it('이벤트 이름을 message로, category: security를 붙여 warn으로 남긴다', () => {
    const lines: Array<[string, Record<string, unknown> | undefined]> = [];
    const log = { info: () => {}, warn: (m: string, f?: Record<string, unknown>) => lines.push([m, f]), error: () => {} };
    logSecurityEvent(log, 'auth_login_failed', { ip: '1.1.1.1', emailHash: 'h', userId: undefined });
    expect(lines).toEqual([['auth_login_failed', { category: 'security', ip: '1.1.1.1', emailHash: 'h' }]]);
  });
});

describe('createEmailHasher — HMAC', () => {
  it('정규화(trim·소문자) 후 같은 값, 원문·평문 sha256과 다르고 시크릿마다 다르다', () => {
    const hash = createEmailHasher('secret-a');
    const value = hash(' User@Tooday.App ');
    expect(value).toBe(hash('user@tooday.app'));
    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(value).not.toBe(new Bun.CryptoHasher('sha256').update('user@tooday.app').digest('hex'));
    expect(value).not.toBe(createEmailHasher('secret-b')('user@tooday.app'));
  });
});

describe('requestIdOf', () => {
  const readRequestId = async (headers: Record<string, string>, fromContext?: string) => {
    const app = new Hono<{ Variables: RequestIdVariables }>();
    app.get('/', (c) => {
      if (fromContext !== undefined) c.set('requestId', fromContext);
      return c.json({ requestId: requestIdOf(c) ?? null });
    });
    const res = await app.request('/', { headers });
    return ((await res.json()) as { requestId: string | null }).requestId;
  };

  it('요청 로거가 정한 값을 헤더보다 먼저 쓴다', async () => {
    expect(await readRequestId({ [REQUEST_ID_HEADER]: 'header-id-123' }, 'context-id-123')).toBe('context-id-123');
  });

  it('컨텍스트 값이 없으면 형식이 맞는 헤더를 받는다', async () => {
    expect(await readRequestId({ [REQUEST_ID_HEADER]: 'header-id-123' })).toBe('header-id-123');
  });

  it('JSON을 깨는 위조 헤더는 받지 않는다', async () => {
    expect(await readRequestId({ [REQUEST_ID_HEADER]: 'abcdefgh"}' })).toBeNull();
  });
});
