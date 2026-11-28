import { describe, expect, it } from 'bun:test';
import { createEmailHasher, logSecurityEvent } from '@bff/platform/security-events';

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
