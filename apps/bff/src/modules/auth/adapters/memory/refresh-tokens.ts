import type { RefreshToken, RefreshTokenStore, RotateOptions } from '#bff/modules/auth/ports';
import {
  isRefreshTokenExpired,
  newChildRefreshToken,
  newSessionRefreshToken,
  newSuccessorToken,
  rotatedRefreshToken,
  sessionIdOfToken,
} from '#bff/modules/auth/refresh-token';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

interface TokenRecord extends RefreshToken {
  supersededAt: number | null;
  successor: { token: string; refreshKey: string } | null;
}

function isRepeatOf(record: TokenRecord | undefined, refreshKey: string | undefined, current: TokenRecord | undefined): boolean {
  const successor = record?.successor;
  return !!successor && successor.refreshKey === refreshKey && successor.token === current?.token;
}

export class InMemoryRefreshTokenStore implements RefreshTokenStore {
  private readonly tokens = new Map<string, TokenRecord>();
  private readonly idleTtlMs: number;
  private readonly absoluteTtlMs: number;

  private readonly reuseGraceMs: number;

  constructor({
    idleTtlMs,
    absoluteTtlMs,
    reuseGraceMs = 0,
  }: { idleTtlMs: number; absoluteTtlMs: number; reuseGraceMs?: number }) {
    this.idleTtlMs = idleTtlMs;
    this.absoluteTtlMs = absoluteTtlMs;
    this.reuseGraceMs = reuseGraceMs;
  }

  async issue(userId: string): Promise<RefreshToken> {
    const token = newSessionRefreshToken({
      userId,
      now: Date.now(),
      idleTtlMs: this.idleTtlMs,
      absoluteTtlMs: this.absoluteTtlMs,
    });
    this.tokens.set(token.token, { ...token, supersededAt: null, successor: null });
    return token;
  }

  async issueChild(parentSessionId: string): Promise<RefreshToken | null> {
    const now = Date.now();
    const parent = this.currentOf(parentSessionId, now);
    if (!parent || parent.parentSessionId !== null) return null;
    const child = newChildRefreshToken({ parent, now, idleTtlMs: this.idleTtlMs });
    this.deleteWhere((record) => record.parentSessionId === parentSessionId);
    this.tokens.set(child.token, { ...child, supersededAt: null, successor: null });
    return child;
  }

  async findRenewableUserId(token: string, refreshKey?: string): Promise<string | null> {
    const stored = this.tokens.get(token);
    if (!stored) return null;
    if (stored.supersededAt === null) return stored.userId;
    return isRepeatOf(stored, refreshKey, this.currentOf(stored.sessionId, Date.now())) ? stored.userId : null;
  }

  async rotate(token: string, { refreshKey, onReuseDetected }: RotateOptions = {}): Promise<RefreshToken | null> {
    const now = Date.now();
    const record = this.tokens.get(token);
    const sessionId = sessionIdOfToken(token);
    const current = sessionId === null ? undefined : this.currentOf(sessionId, now);
    if (!current) return null;
    if (current.parentSessionId !== null && !this.currentOf(current.parentSessionId, now)) {
      this.revokeSession(current.sessionId);
      return null;
    }

    if (current.token !== token) {
      // 이미 회전된(supersede된) 토큰의 재제시. 같은 갱신 키의 재시도면 그때의 새 토큰을 다시 준다.
      // 그 밖에는 유예 안이면 회전만 거절(T063), 지나면 탈취 신호 → 세션 전체 무효화.
      if (isRepeatOf(record, refreshKey, current)) return current;
      if (record?.supersededAt && now - record.supersededAt < this.reuseGraceMs) {
        throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);
      }
      this.revokeSession(current.sessionId);
      onReuseDetected?.({ userId: current.userId, sessionId: current.sessionId });
      return null;
    }

    // 옛 토큰은 supersede 마킹만(재사용 탐지용, 만료 시 스윕이 청소), 새 토큰은 같은 세션으로.
    const next = rotatedRefreshToken({
      token: newSuccessorToken({ token, refreshKey }).token,
      previous: current,
      now,
      idleTtlMs: this.idleTtlMs,
    });
    current.supersededAt = now;
    current.expiresAt = next.expiresAt;
    current.successor = refreshKey === undefined ? null : { token: next.token, refreshKey };
    this.tokens.set(next.token, { ...next, supersededAt: null, successor: null });
    return next;
  }

  async revoke(token: string): Promise<void> {
    const sessionId = sessionIdOfToken(token);
    const session = [...this.tokens.values()].find((record) => record.sessionId === sessionId);
    if (session) this.revokeSession(session.parentSessionId ?? session.sessionId);
  }

  async revokeAllForUser(userId: string): Promise<void> {
    this.deleteWhere((record) => record.userId === userId);
  }

  async revokeAll(): Promise<void> {
    this.tokens.clear();
  }

  async isSessionLive(sessionId: string): Promise<boolean> {
    return this.currentOf(sessionId, Date.now()) !== undefined;
  }

  async deleteExpired(limit: number): Promise<number> {
    const now = Date.now();
    let deleted = 0;
    for (const [token, record] of this.tokens) {
      if (deleted >= limit) break;
      if (isRefreshTokenExpired(record, now)) {
        this.tokens.delete(token);
        deleted += 1;
      }
    }
    return deleted;
  }

  private currentOf(sessionId: string, now: number): TokenRecord | undefined {
    for (const record of this.tokens.values()) {
      if (record.sessionId === sessionId && record.supersededAt === null && !isRefreshTokenExpired(record, now)) return record;
    }
    return undefined;
  }

  private revokeSession(sessionId: string): void {
    this.deleteWhere((record) => record.sessionId === sessionId || record.parentSessionId === sessionId);
  }

  private deleteWhere(matches: (record: TokenRecord) => boolean): void {
    for (const [token, record] of this.tokens) {
      if (matches(record)) this.tokens.delete(token);
    }
  }
}
