import type { User } from '@tooday/shared';
import { type Kysely, sql } from 'kysely';
import { DatabaseError } from 'pg';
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
import { withAuditEvent } from '#bff/platform/db/audit';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { normalizeEmail } from '#bff/platform/email';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { newId } from '#bff/platform/ids';

/** PostgreSQL 유니크 제약 위반(23505) */
function isUniqueViolation(error: unknown): boolean {
  return error instanceof DatabaseError && error.code === '23505';
}

const passwordVersion = sql<string>`encode(sha256(convert_to(password_hash, 'UTF8')), 'hex')`;

export class SqlUserStore implements UserStore {
  /** hasher — argon2 동시성 제한(T052 C). 운영 조립은 제한된 구현을 넣는다 */
  constructor(
    private readonly db: Kysely<DatabaseSchema>,
    private readonly hasher: PasswordHasher = unboundedPasswordHasher,
  ) {}

  async create({ email, password, name, signupKey, requestId }: CreateUserInput): Promise<User> {
    const normalizedEmail = normalizeEmail(email);
    const existing = await this.db.selectFrom('users').select('id').where('email', '=', normalizedEmail).executeTakeFirst();
    if (existing) {
      throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);
    }
    const user: User = { id: newId(), email: normalizedEmail, name };
    const passwordHash = await this.hasher.hash(password);
    try {
      await withAuditEvent(this.db, { event: 'auth_signup', userId: user.id, requestId }, (tx) =>
        tx
          .insertInto('users')
          .values({ ...user, password_hash: passwordHash, sessions_valid_after: null, signup_key: signupKey ?? null })
          .returning('id')
          .executeTakeFirst(),
      );
    } catch (error) {
      // T066: 같은 이메일 동시 가입 — 둘 다 위 조회를 통과하면 늦은 쪽이 유니크 제약에 걸린다. 500 대신 EMAIL_TAKEN.
      if (isUniqueViolation(error)) throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);
      throw error;
    }
    return user;
  }

  async verifySignup({ email, password, signupKey }: VerifySignupInput): Promise<VerifiedCredentials | null> {
    if (signupKey === undefined) return null;
    const row = await this.db
      .selectFrom('users')
      .select(['id', 'email', 'name', 'password_hash', passwordVersion.as('version')])
      .where('email', '=', normalizeEmail(email))
      .where('signup_key', '=', signupKey)
      .executeTakeFirst();
    if (!row || !(await this.hasher.verify(password, row.password_hash))) return null;
    return { user: { id: row.id, email: row.email, name: row.name }, verified: { userId: row.id, version: row.version } };
  }

  async verifyCredentials({ email, password }: { email: string; password: string }): Promise<VerifiedCredentials | null> {
    const row = await this.db
      .selectFrom('users')
      .select(['id', 'email', 'name', 'password_hash', passwordVersion.as('version')])
      .where('email', '=', normalizeEmail(email))
      .executeTakeFirst();
    // 사용자가 없어도 더미 해시로 같은 비용의 검증을 수행한다(T051 타이밍 균일화)
    const valid = await verifyPasswordUniformly(password, row?.password_hash ?? null, this.hasher);
    if (!valid || !row) return null;
    return { user: { id: row.id, email: row.email, name: row.name }, verified: { userId: row.id, version: row.version } };
  }

  async verifyPasswordById({ userId, password }: { userId: string; password: string }): Promise<VerifiedPassword | null> {
    const row = await this.db
      .selectFrom('users')
      .select(['password_hash', passwordVersion.as('version')])
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!row || !(await this.hasher.verify(password, row.password_hash))) return null;
    return { userId, version: row.version };
  }

  async isPasswordCurrent({ userId, version }: VerifiedPassword): Promise<boolean> {
    const row = await this.db
      .selectFrom('users')
      .select('id')
      .where('id', '=', userId)
      .where(passwordVersion, '=', version)
      .executeTakeFirst();
    return row !== undefined;
  }

  async replacePassword({
    verified: { userId, version },
    newPassword,
    requestId,
  }: ReplacePasswordInput): Promise<ReplacedPassword | null> {
    const passwordHash = await this.hasher.hash(newPassword);
    const validAfterSeconds = currentSessionCutoffSeconds();
    const updated = await withAuditEvent(this.db, { event: 'auth_password_changed', userId, requestId }, (tx) =>
      tx
        .updateTable('users')
        .set({ password_hash: passwordHash, sessions_valid_after: new Date(validAfterSeconds * 1000), signup_key: null })
        .where('id', '=', userId)
        .where(passwordVersion, '=', version)
        .returning(passwordVersion.as('version'))
        .executeTakeFirst(),
    );
    return updated ? { verified: { userId, version: updated.version }, validAfterSeconds } : null;
  }

  async deleteAccount({ verified: { userId, version }, requestId }: DeleteAccountInput): Promise<boolean> {
    // tasks·projects·sync_counters·refresh_tokens는 users FK on delete cascade로 함께 지워진다.
    const deleted = await withAuditEvent(this.db, { event: 'auth_account_deleted', userId, requestId }, (tx) =>
      tx.deleteFrom('users').where('id', '=', userId).where(passwordVersion, '=', version).returning('id').executeTakeFirst(),
    );
    return deleted !== undefined;
  }

  async getSessionCutoff(userId: string): Promise<SessionCutoff> {
    const row = await this.db.selectFrom('users').select('sessions_valid_after').where('id', '=', userId).executeTakeFirst();
    if (!row) return { exists: false, validAfterSeconds: null };
    const at = row.sessions_valid_after;
    return { exists: true, validAfterSeconds: at ? Math.floor(at.getTime() / 1000) : null };
  }

  async setSessionsValidAfter({ userId, validAfterSeconds, event, requestId }: SetSessionsValidAfterInput): Promise<void> {
    await withAuditEvent(this.db, { event, userId, requestId }, (tx) =>
      tx
        .updateTable('users')
        .set({ sessions_valid_after: new Date(validAfterSeconds * 1000) })
        .where('id', '=', userId)
        .returning('id')
        .executeTakeFirst(),
    );
  }
}
