import type { RefreshToken } from '#bff/modules/auth/ports';

const SESSION_SEPARATOR = '.';

function randomSecret(): string {
  return crypto.getRandomValues(Buffer.alloc(32)).toString('hex');
}

function sessionIdFromSecret(sessionSecret: string): string {
  const bytes = new Bun.CryptoHasher('sha256').update(sessionSecret).digest().subarray(0, 16);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x80, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

export function sessionIdOfToken(token: string): string | null {
  const [sessionSecret, tokenSecret] = token.split(SESSION_SEPARATOR);
  return sessionSecret && tokenSecret ? sessionIdFromSecret(sessionSecret) : null;
}

function inSessionOf(token: string, tokenSecret: string): string {
  return token.slice(0, token.indexOf(SESSION_SEPARATOR) + 1) + tokenSecret;
}

export function deriveSuccessorToken({ token, refreshKey, seed }: { token: string; refreshKey: string; seed: string }): string {
  return inSessionOf(token, new Bun.CryptoHasher('sha256', seed).update(`${token}:${refreshKey}`).digest('hex'));
}

export function newSuccessorToken({ token, refreshKey }: { token: string; refreshKey?: string }): {
  token: string;
  seed: string | null;
} {
  const random = randomSecret();
  return refreshKey === undefined
    ? { token: inSessionOf(token, random), seed: null }
    : { token: deriveSuccessorToken({ token, refreshKey, seed: random }), seed: random };
}

function newSession(): Pick<RefreshToken, 'token' | 'sessionId'> {
  const sessionSecret = randomSecret();
  return {
    token: `${sessionSecret}${SESSION_SEPARATOR}${randomSecret()}`,
    sessionId: sessionIdFromSecret(sessionSecret),
  };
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
    ...newSession(),
    userId,
    parentSessionId: null,
    expiresAt: Math.min(now + idleTtlMs, absoluteExpiresAt),
    absoluteExpiresAt,
    sessionCreatedAt: now,
  };
}

export function newChildRefreshToken({
  parent,
  now,
  idleTtlMs,
}: {
  parent: Pick<RefreshToken, 'userId' | 'sessionId' | 'absoluteExpiresAt' | 'sessionCreatedAt'>;
  now: number;
  idleTtlMs: number;
}): RefreshToken {
  return {
    ...newSession(),
    userId: parent.userId,
    parentSessionId: parent.sessionId,
    expiresAt: Math.min(now + idleTtlMs, parent.absoluteExpiresAt),
    absoluteExpiresAt: parent.absoluteExpiresAt,
    sessionCreatedAt: parent.sessionCreatedAt,
  };
}

export function rotatedRefreshToken({
  token,
  previous,
  now,
  idleTtlMs,
}: {
  token: string;
  previous: Pick<RefreshToken, 'userId' | 'sessionId' | 'parentSessionId' | 'absoluteExpiresAt' | 'sessionCreatedAt'>;
  now: number;
  idleTtlMs: number;
}): RefreshToken {
  return {
    token,
    userId: previous.userId,
    sessionId: previous.sessionId,
    parentSessionId: previous.parentSessionId,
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
