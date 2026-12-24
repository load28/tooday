import type { RefreshToken } from '#bff/modules/auth/ports';
import { newId } from '#bff/platform/ids';

export function generateRefreshToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function deriveSuccessorToken({ token, refreshKey, seed }: { token: string; refreshKey: string; seed: string }): string {
  return new Bun.CryptoHasher('sha256', seed).update(`${token}:${refreshKey}`).digest('hex');
}

export function newSuccessorToken({ token, refreshKey }: { token: string; refreshKey?: string }): {
  token: string;
  seed: string | null;
} {
  const random = generateRefreshToken();
  return refreshKey === undefined
    ? { token: random, seed: null }
    : { token: deriveSuccessorToken({ token, refreshKey, seed: random }), seed: random };
}

export function newSessionRefreshToken({
  userId,
  now,
  idleTtlMs,
  absoluteTtlMs,
}: {
  userId: string;
  now: number;
  idleTtlMs: number;
  absoluteTtlMs: number;
}): RefreshToken {
  const absoluteExpiresAt = now + absoluteTtlMs;
  return {
    token: generateRefreshToken(),
    userId,
    sessionId: newId(),
    expiresAt: Math.min(now + idleTtlMs, absoluteExpiresAt),
    absoluteExpiresAt,
    sessionCreatedAt: now,
  };
}

export function rotatedRefreshToken({
  token,
  previous,
  now,
  idleTtlMs,
}: {
  token: string;
  previous: Pick<RefreshToken, 'userId' | 'sessionId' | 'absoluteExpiresAt' | 'sessionCreatedAt'>;
  now: number;
  idleTtlMs: number;
}): RefreshToken {
  return {
    token,
    userId: previous.userId,
    sessionId: previous.sessionId,
    expiresAt: Math.min(now + idleTtlMs, previous.absoluteExpiresAt),
    absoluteExpiresAt: previous.absoluteExpiresAt,
    sessionCreatedAt: previous.sessionCreatedAt,
  };
}

export function isRefreshTokenExpired(token: Pick<RefreshToken, 'expiresAt' | 'absoluteExpiresAt'>, now: number): boolean {
  return token.expiresAt <= now || token.absoluteExpiresAt <= now;
}

/** 저장용 해시 — 토큰 원문은 클라이언트만 가진다. 저장소 유출이 세션 탈취로 이어지지 않게 한다. */
export function hashRefreshToken(token: string): string {
  return new Bun.CryptoHasher('sha256').update(token).digest('hex');
}
