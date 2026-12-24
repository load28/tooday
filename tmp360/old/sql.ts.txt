import type { User } from '@tooday/shared';
import { type Kysely, type Selectable, sql, type Transaction } from 'kysely';
import { DatabaseError } from 'pg';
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
  deriveSuccessorToken,
  hashRefreshToken,
  isRefreshTokenExpired,
  newSessionRefreshToken,
  newSuccessorToken,
  rotatedRefreshToken,
  sessionIdOfToken,
} from '#bff/modules/auth/refresh-token';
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

/**
 * T063: 세션 단위 트랜잭션 잠금. 두 정수 키 형식으로 사용자별 쓰기 잠금(단일 bigint)·주기 작업 잠금(7001)과 키 공간을 나눈다.
 * 그 세션의 사용자 행도 함께 잠근다. 계정 삭제는 사용자 행부터 지우므로, 토큰부터 잠그면 서로 기다린다(T341).
 */
const SESSION_LOCK_NAMESPACE = 7002;

async function lockSession(tx: Transaction<DatabaseSchema>, sessionId: string): Promise<boolean> {
  const { rows } = await sql`
    select pg_advisory_xact_lock(${SESSION_LOCK_NAMESPACE}, hashtext(${sessionId})) from users
    where id = (select user_id from refresh_tokens where session_id = ${sessionId} limit 1)
    for key share
  `.execute(tx);
  return rows.length > 0;
}

type RefreshTokenRow = Selectable<DatabaseSchema['refresh_tokens']>;

function toRefreshToken(token: string, row: RefreshTokenRow): RefreshToken {
  return {
    token,
    userId: row.user_id,
    sessionId: row.session_id,
    expiresAt: row.expires_at.getTime(),
    absoluteExpiresAt: row.absolute_expires_at.getTime(),
    sessionCreatedAt: row.session_created_at.getTime(),
  };
}

function repeatedToken({
  token,
  refreshKey,
  record,
  current,
}: {
  token: string;
  refreshKey: string | undefined;
  record: RefreshTokenRow;
  current: RefreshTokenRow;
}): string | null {
  if (refreshKey === undefined || record.successor_seed === null) return null;
  const successor = deriveSuccessorToken({ token, refreshKey, seed: record.successor_seed });
  return hashRefreshToken(successor) === current.token_hash ? successor : null;
}

function isRowExpired(row: { expires_at: Date; absolute_expires_at: Date }, now: number): boolean {
  return isRefreshTokenExpired(
    { expiresAt: row.expires_at.getTime(), absoluteExpiresAt: row.absolute_expires_at.getTime() },
    now,
  );
}

export class SqlRefreshTokenStore implements RefreshTokenStore {
  private readonly db: Kysely<DatabaseSchema>;
  private readonly idleTtlMs: number;
  private readonly absoluteTtlMs: number;

  private readonly reuseGraceMs: number;

  constructor({
    db,
    idleTtlMs,
    absoluteTtlMs,
    reuseGraceMs,
  }: {
    db: Kysely<DatabaseSchema>;
    idleTtlMs: number;
    absoluteTtlMs: number;
    /** T063: 회전된 토큰이 이 시간 안에 다시 오면 재사용으로 보지 않는다(세션 유지, 회전만 거절). */
    reuseGraceMs: number;
  }) {
    this.db = db;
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
    await this.db.insertInto('refresh_tokens').values(this.toRow(token)).execute();
    return token;
  }

  async findRenewableUserId(token: string, refreshKey?: string): Promise<string | null> {
    const row = await this.findRow(this.db, token);
    if (!row) return null;
    if (row.superseded_at === null) return row.user_id;
    const current = await this.findCurrent(this.db, row.session_id, Date.now());
    return current && repeatedToken({ token, refreshKey, record: row, current }) ? row.user_id : null;
  }

  /**
   * T063: 회전은 세션 단위 advisory lock 안에서 한다. 같은 세션의 회전·폐기가 서로를 기다리므로
   * 동시 회전 둘이 모두 성공하지 않고, 폐기 직후 회전이 새 토큰을 써서 세션을 되살리지 않는다.
   * supersede는 `superseded_at IS NULL` 가드를 건 UPDATE라 한 번만 성공한다.
   */
  async rotate(token: string, { refreshKey, onReuseDetected }: RotateOptions = {}): Promise<RefreshToken | null> {
    const hash = hashRefreshToken(token);
    const sessionId = await this.findSessionId(token);
    if (!sessionId) return null;

    let reuse: { userId: string; sessionId: string } | null = null;
    const renewed = await this.db.transaction().execute(async (tx) => {
      if (!(await lockSession(tx, sessionId))) return null;
      const now = Date.now();
      const current = await this.findCurrent(tx, sessionId, now);
      if (!current) return null;

      if (current.token_hash !== hash) {
        const record = await this.findRow(tx, token);
        const repeated = record && repeatedToken({ token, refreshKey, record, current });
        if (repeated) return toRefreshToken(repeated, current);
        // 유예 안의 재제시(같은 브라우저의 동시 갱신)는 세션을 유지하고 회전만 거절한다.
        if (record?.superseded_at && now - record.superseded_at.getTime() < this.reuseGraceMs) {
          throw new DomainError(DOMAIN_ERROR_CODES.REFRESH_SUPERSEDED);
        }
        // 유예가 지난 재제시 = 탈취 신호 → 세션 전체 무효화.
        await tx.deleteFrom('refresh_tokens').where('session_id', '=', sessionId).execute();
        reuse = { userId: current.user_id, sessionId };
        return null;
      }

      // idle는 슬라이딩(now+idle)하되 absolute 캡을 넘지 못한다. 세션은 유지.
      const next = newSuccessorToken({ token, refreshKey });
      const rotated = rotatedRefreshToken({
        token: next.token,
        previous: toRefreshToken(token, current),
        now,
        idleTtlMs: this.idleTtlMs,
      });
      // 옛 토큰은 지우지 않고 supersede 마킹만 한다(재사용 탐지용, 만료 시 스윕이 청소).
      const marked = await tx
        .updateTable('refresh_tokens')
        .set({ superseded_at: new Date(now), successor_seed: next.seed, expires_at: new Date(rotated.expiresAt) })
        .where('token_hash', '=', hash)
        .where('superseded_at', 'is', null)
        .returning('token_hash')
        .executeTakeFirst();
      if (!marked) return null;
      await tx.insertInto('refresh_tokens').values(this.toRow(rotated)).execute();
      return rotated;
    });
    if (reuse) onReuseDetected?.(reuse);
    return renewed;
  }

  async revoke(token: string): Promise<void> {
    const sessionId = await this.findSessionId(token);
    if (sessionId) await this.revokeSession(sessionId);
  }

  async revokeAllForUser(userId: string): Promise<void> {
    // refresh_tokens_user_id 인덱스(옛 sessions_user_id)를 탄다.
    const sessions = await this.db
      .selectFrom('refresh_tokens')
      .select('session_id')
      .distinct()
      .where('user_id', '=', userId)
      .execute();
    for (const { session_id } of sessions) {
      await this.revokeSession(session_id);
    }
  }

  async revokeAll(): Promise<void> {
    // TRUNCATE는 ACCESS EXCLUSIVE 잠금으로 진행 중인 회전 트랜잭션이 끝나기를 기다린 뒤 그 새 토큰까지 지운다.
    await sql`truncate table refresh_tokens`.execute(this.db);
  }

  async isSessionLive(sessionId: string): Promise<boolean> {
    // 세션은 자기 리프레시 토큰으로 존재한다 — 폐기되면 행이 사라지고, 아직 회전되지 않은 마지막 토큰과 함께 만료된다.
    return (await this.findCurrent(this.db, sessionId, Date.now())) !== undefined;
  }

  async deleteExpired(limit: number): Promise<number> {
    const now = new Date();
    // 드라이버별 affected-rows 보고 차이를 타지 않도록 RETURNING으로 직접 센다.
    const { rows } = await sql<{ count: number }>`
      with victims as (
        select token_hash from refresh_tokens
        where expires_at <= ${now} or absolute_expires_at <= ${now}
        limit ${limit}
        for update skip locked
      ), removed as (
        delete from refresh_tokens r using victims v where r.token_hash = v.token_hash
        returning 1
      )
      select count(*)::int as count from removed
    `.execute(this.db);
    return rows[0]?.count ?? 0;
  }

  private findRow(db: Kysely<DatabaseSchema>, token: string) {
    return db.selectFrom('refresh_tokens').selectAll().where('token_hash', '=', hashRefreshToken(token)).executeTakeFirst();
  }

  private async findCurrent(db: Kysely<DatabaseSchema>, sessionId: string, now: number): Promise<RefreshTokenRow | undefined> {
    const unrotated = await db
      .selectFrom('refresh_tokens')
      .selectAll()
      .where('session_id', '=', sessionId)
      .where('superseded_at', 'is', null)
      .execute();
    return unrotated.find((row) => !isRowExpired(row, now));
  }

  private async findSessionId(token: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('refresh_tokens')
      .select('session_id')
      .where('token_hash', '=', hashRefreshToken(token))
      .executeTakeFirst();
    return row?.session_id ?? sessionIdOfToken(token);
  }

  private async revokeSession(sessionId: string): Promise<void> {
    // T063: 회전과 같은 세션 잠금 — 진행 중인 회전이 끝난 뒤 그 새 토큰까지 함께 지운다.
    await this.db.transaction().execute(async (tx) => {
      if (!(await lockSession(tx, sessionId))) return;
      await tx.deleteFrom('refresh_tokens').where('session_id', '=', sessionId).execute();
    });
  }

  private toRow(token: RefreshToken) {
    return {
      token_hash: hashRefreshToken(token.token),
      user_id: token.userId,
      session_id: token.sessionId,
      expires_at: new Date(token.expiresAt),
      absolute_expires_at: new Date(token.absoluteExpiresAt),
      superseded_at: null,
      session_created_at: new Date(token.sessionCreatedAt),
    };
  }
}
