import type { User } from '@tooday/shared';
import type { PasswordHasher } from '#bff/modules/auth/password';
import { unboundedPasswordHasher, verifyPasswordUniformly } from '#bff/modules/auth/password';
import type {
  CreateUserInput,
  DeleteAccountInput,
  RefreshToken,
  RefreshTokenStore,
  ReplacedPassword,
  ReplacePasswordInput,
  RotateOptions,
  SessionCutoff,
  SetSessionsValidAfterInput,
  UserStore,
  VerifiedCredentials,
  VerifiedPassword,
  VerifySignupInput,
} from '#bff/modules/auth/ports';
import {
  isRefreshTokenExpired,
  newSessionRefreshToken,
  newSuccessorToken,
  rotatedRefreshToken,
  sessionIdOfToken,
} from '#bff/modules/auth/refresh-token';
import { currentSessionCutoffSeconds } from '#bff/modules/auth/session-cutoff';
import type { AuditEvent } from '#bff/platform/db/audit';
import { normalizeEmail } from '#bff/platform/email';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { newId } from '#bff/platform/ids';

interface UserRecord extends User {
  passwordHash: string;
  signupKey: string | null;
  /** unix 초. null이면 전역 무효화 없음 */
  sessionsValidAfter: number | null;
}

function toUser({ id, email, name }: UserRecord): User {
  return { id, email, name };
}

function passwordVersion(passwordHash: string): string {
  return new Bun.CryptoHasher('sha256').update(passwordHash).digest('hex');
}

export class InMemoryUserStore implements UserStore {
  private readonly byId = new Map<string, UserRecord>();
  private readonly idByEmail = new Map<string, string>();
  readonly auditEvents: AuditEvent[] = [];

  /** hasher — argon2 동시성 제한(T052 C). 기본은 제한 없음 */
  constructor(private readonly hasher: PasswordHasher = unboundedPasswordHasher) {}

  async create({ email, password, name, signupKey, requestId }: CreateUserInput): Promise<User> {
    const normalizedEmail = normalizeEmail(email);
    if (this.idByEmail.has(normalizedEmail)) {
      throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);
    }
    const record: UserRecord = {
      id: newId(),
      email: normalizedEmail,
      name,
      passwordHash: await this.hasher.hash(password),
      signupKey: signupKey ?? null,
      sessionsValidAfter: null,
    };
    // 해시를 기다리는 사이 같은 이메일 가입이 끝났을 수 있다 — DB의 유니크 제약과 같은 결과를 낸다(T066).
    if (this.idByEmail.has(normalizedEmail)) {
      throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);
    }
    this.byId.set(record.id, record);
    this.idByEmail.set(normalizedEmail, record.id);
    this.auditEvents.push({ event: 'auth_signup', userId: record.id, requestId });
    return toUser(record);
  }

  async verifySignup({ email, password, signupKey }: VerifySignupInput): Promise<VerifiedCredentials | null> {
    const record = this.byId.get(this.idByEmail.get(normalizeEmail(email)) ?? '');
    if (!record || signupKey === undefined || record.signupKey !== signupKey) return null;
    const { passwordHash } = record;
    if (!(await this.hasher.verify(password, passwordHash))) return null;
    return { user: toUser(record), verified: { userId: record.id, version: passwordVersion(passwordHash) } };
  }

  async verifyCredentials({ email, password }: { email: string; password: string }): Promise<VerifiedCredentials | null> {
    const id = this.idByEmail.get(normalizeEmail(email));
    const record = id ? this.byId.get(id) : undefined;
    const passwordHash = record?.passwordHash ?? null;
    // 사용자가 없어도 더미 해시로 같은 비용의 검증을 수행한다(T051 타이밍 균일화)
    const valid = await verifyPasswordUniformly(password, passwordHash, this.hasher);
    if (!valid || !record || passwordHash === null) return null;
    return { user: toUser(record), verified: { userId: record.id, version: passwordVersion(passwordHash) } };
  }

  async verifyPasswordById({ userId, password }: { userId: string; password: string }): Promise<VerifiedPassword | null> {
    const passwordHash = this.byId.get(userId)?.passwordHash;
    if (passwordHash === undefined || !(await this.hasher.verify(password, passwordHash))) return null;
    return { userId, version: passwordVersion(passwordHash) };
  }

  async isPasswordCurrent(verified: VerifiedPassword): Promise<boolean> {
    return this.findVerified(verified) !== undefined;
  }

  async replacePassword({ verified, newPassword, requestId }: ReplacePasswordInput): Promise<ReplacedPassword | null> {
    const passwordHash = await this.hasher.hash(newPassword);
    const validAfterSeconds = currentSessionCutoffSeconds();
    const record = this.findVerified(verified);
    if (!record) return null;
    record.passwordHash = passwordHash;
    record.sessionsValidAfter = validAfterSeconds;
    record.signupKey = null;
    this.auditEvents.push({ event: 'auth_password_changed', userId: record.id, requestId });
    return { verified: { userId: record.id, version: passwordVersion(passwordHash) }, validAfterSeconds };
  }

  async deleteAccount({ verified, requestId }: DeleteAccountInput): Promise<boolean> {
    const record = this.findVerified(verified);
    if (!record) return false;
    this.byId.delete(record.id);
    this.idByEmail.delete(record.email);
    this.auditEvents.push({ event: 'auth_account_deleted', userId: record.id, requestId });
    return true;
  }

  async getSessionCutoff(userId: string): Promise<SessionCutoff> {
    const record = this.byId.get(userId);
    if (!record) return { exists: false, validAfterSeconds: null };
    return { exists: true, validAfterSeconds: record.sessionsValidAfter };
  }

  async setSessionsValidAfter({ userId, validAfterSeconds, event, requestId }: SetSessionsValidAfterInput): Promise<void> {
    const record = this.byId.get(userId);
    if (!record) return;
    record.sessionsValidAfter = validAfterSeconds;
    this.auditEvents.push({ event, userId, requestId });
  }

  private findVerified({ userId, version }: VerifiedPassword): UserRecord | undefined {
    const record = this.byId.get(userId);
    return record && passwordVersion(record.passwordHash) === version ? record : undefined;
  }

  /**
   * UserStore 포트 밖 메서드 — 인메모리 세계의 users 테이블 읽기.
   * 테스트 조립 루트가 이 인스턴스를 user 모듈의 UserReader로도 물린다(구조적 타이핑,
   * SQL 세계에서 두 모듈의 어댑터가 같은 테이블을 보는 것과 동형).
   */
  async findById(id: string): Promise<User | null> {
    const record = this.byId.get(id);
    return record ? toUser(record) : null;
  }
}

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

  async findRenewableUserId(token: string, refreshKey?: string): Promise<string | null> {
    const stored = this.tokens.get(token);
    if (!stored) return null;
    if (stored.supersededAt === null) return stored.userId;
    return isRepeatOf(stored, refreshKey, this.currentOf(stored.sessionId, Date.now())) ? stored.userId : null;
  }

  async rotate(token: string, { refreshKey, onReuseDetected }: RotateOptions = {}): Promise<RefreshToken | null> {
    const now = Date.now();
    const record = this.tokens.get(token);
    const sessionId = this.sessionIdOf(token);
    const current = sessionId === null ? undefined : this.currentOf(sessionId, now);
    if (!current) return null;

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
    const sessionId = this.sessionIdOf(token);
    if (sessionId) this.revokeSession(sessionId);
  }

  async revokeAllForUser(userId: string): Promise<void> {
    for (const [token, record] of this.tokens) {
      if (record.userId === userId) this.tokens.delete(token);
    }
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

  private sessionIdOf(token: string): string | null {
    return this.tokens.get(token)?.sessionId ?? sessionIdOfToken(token);
  }

  private currentOf(sessionId: string, now: number): TokenRecord | undefined {
    for (const record of this.tokens.values()) {
      if (record.sessionId === sessionId && record.supersededAt === null && !isRefreshTokenExpired(record, now)) return record;
    }
    return undefined;
  }

  private revokeSession(sessionId: string): void {
    for (const [token, record] of this.tokens) {
      if (record.sessionId === sessionId) this.tokens.delete(token);
    }
  }
}
