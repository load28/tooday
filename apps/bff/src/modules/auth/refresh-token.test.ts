import { describe, expect, it } from 'bun:test';
import { deriveSuccessorToken, isRefreshTokenExpired } from '#bff/modules/auth/refresh-token';

describe('deriveSuccessorToken (T267)', () => {
  const input = { token: 'old-token', refreshKey: 'refresh-key', seed: 'seed' };

  it('같은 재료면 같은 토큰을 다시 만든다', () => {
    expect(deriveSuccessorToken(input)).toMatch(/^[0-9a-f]{64}$/);
    expect(deriveSuccessorToken({ ...input })).toBe(deriveSuccessorToken(input));
  });

  it.each([{ token: 'other' }, { refreshKey: 'other' }, { seed: 'other' }])('재료가 하나라도 다르면 다른 토큰이다: %j', (other) => {
    expect(deriveSuccessorToken({ ...input, ...other })).not.toBe(deriveSuccessorToken(input));
  });
});

describe('isRefreshTokenExpired', () => {
  it('idle·absolute 만료 시각이 모두 지금보다 뒤면 살아 있다', () => {
    expect(isRefreshTokenExpired({ expiresAt: 101, absoluteExpiresAt: 201 }, 100)).toBe(false);
  });

  it('idle 만료 시각에 이르면 만료다', () => {
    expect(isRefreshTokenExpired({ expiresAt: 100, absoluteExpiresAt: 201 }, 100)).toBe(true);
    expect(isRefreshTokenExpired({ expiresAt: 99, absoluteExpiresAt: 201 }, 100)).toBe(true);
  });

  it('absolute 만료 시각에 이르면 idle이 남아도 만료다', () => {
    expect(isRefreshTokenExpired({ expiresAt: 201, absoluteExpiresAt: 100 }, 100)).toBe(true);
    expect(isRefreshTokenExpired({ expiresAt: 201, absoluteExpiresAt: 99 }, 100)).toBe(true);
  });
});
