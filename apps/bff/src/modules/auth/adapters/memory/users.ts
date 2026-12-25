import type { User } from '@tooday/shared';
import type { PasswordHasher } from '#bff/modules/auth/password';
import { unboundedPasswordHasher, verifyPasswordUniformly } from '#bff/modules/auth/password';
import type {
  CreateUserInput,
  DeleteAccountInput,
  ReplacedPassword,
  ReplacePasswordInput,
  SessionCutoff,
  SetSessionsValidAfterInput,
  UserStore,
  VerifiedCredentials,
  VerifiedPassword,
  VerifySignupInput,
} from '#bff/modules/auth/ports';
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
