import { describe, expect, it } from 'bun:test';
import {
  deriveSuccessorToken,
  isRefreshTokenExpired,
  newChildRefreshToken,
  newSessionRefreshToken,
  newSuccessorToken,
  sessionIdOfToken,
} from '#bff/modules/auth/refresh-token';

describe('deriveSuccessorToken (T267)', () => {
  const input = { token: 'old-token', refreshKey: 'refresh-key', seed: 'seed' };

  it('같은 재료면 같은 토큰을 다시 만든다', () => {
    expect(deriveSuccessorToken(input)).toMatch(/^[0-9a-f]{64}$/);
    expect(deriveSuccessorToken({ ...input })).toBe(deriveSuccessorToken(input));
  });

  it.each([{ token: 'other' }, { refreshKey: 'other' }, { seed: 'other' }])('재료가 하나라도 다르면 다른 토큰: %j', (other) => {
    expect(deriveSuccessorToken({ ...input, ...other })).not.toBe(deriveSuccessorToken(input));
  });
});

describe('토큰의 세션 (T329)', () => {
  const UUID_V8 = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('세션 id는 토큰의 세션 비밀에서 나오고, 저장할 수 있는 UUID다', () => {
    const issue = () => newSessionRefreshToken({ userId: 'u', now: 0, idleTtlMs: 1, absoluteTtlMs: 1 });
    const [one, other] = [issue(), issue()];
    expect(one.sessionId).toMatch(UUID_V8);
    expect(sessionIdOfToken(one.token)).toBe(one.sessionId);
    expect(other.sessionId).not.toBe(one.sessionId);
    expect(one.token).not.toContain(one.sessionId);
  });

  it('세션 비밀이 없는 옛 형식의 토큰은 회전해도 옛 형식이다', () => {
    const token = 'a'.repeat(64);
    expect(sessionIdOfToken(token)).toBeNull();
    for (const refreshKey of [undefined, 'k'.repeat(43)]) {
      expect(newSuccessorToken({ token, refreshKey }).token).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

describe('newSessionRefreshToken', () => {
  it.each([
    { idleTtlMs: 60, absoluteTtlMs: 200, expiresAt: 1_060 },
    { idleTtlMs: 300, absoluteTtlMs: 200, expiresAt: 1_200 },
  ])('idle 만료는 absolute 만료를 넘지 않는다: %j (T314)', ({ idleTtlMs, absoluteTtlMs, expiresAt }) => {
    expect(newSessionRefreshToken({ userId: 'u1', now: 1_000, idleTtlMs, absoluteTtlMs })).toMatchObject({
      userId: 'u1',
      expiresAt,
      absoluteExpiresAt: 1_200,
      sessionCreatedAt: 1_000,
    });
  });
});

describe('newChildRefreshToken', () => {
  it.each([
    { idleTtlMs: 60, expiresAt: 1_560 },
    { idleTtlMs: 300, expiresAt: 1_700 },
  ])('앱 세션의 값을 물려받고 idle만 지금부터 센다: %j (T416)', ({ idleTtlMs, expiresAt }) => {
    const parent = { userId: 'u1', sessionId: 's1', absoluteExpiresAt: 1_700, sessionCreatedAt: 1_000 };
    const child = newChildRefreshToken({ parent, now: 1_500, idleTtlMs });
    expect(child).toMatchObject({
      userId: 'u1',
      parentSessionId: 's1',
      expiresAt,
      absoluteExpiresAt: 1_700,
      sessionCreatedAt: 1_000,
    });
    expect(sessionIdOfToken(child.token)).toBe(child.sessionId);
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
