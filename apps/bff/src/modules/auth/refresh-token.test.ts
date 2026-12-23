import { describe, expect, it } from 'bun:test';
import { isRefreshTokenExpired } from '#bff/modules/auth/refresh-token';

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
