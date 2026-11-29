import type { PasswordHasher } from '@bff/modules/auth/password';
import { unboundedPasswordHasher, verifyPasswordUniformly } from '@bff/modules/auth/password';
import type { CreateUserInput, RefreshToken, RefreshTokenStore, RotateHooks, UserStore } from '@bff/modules/auth/ports';
import { generateRefreshToken, hashRefreshToken } from '@bff/modules/auth/refresh-token';
import type { DatabaseSchema } from '@bff/platform/db/schema';
import { DOMAIN_ERROR_CODES, DomainError } from '@bff/platform/errors';
import { newId } from '@bff/platform/ids';
import type { User } from '@tooday/shared';
import type { Kysely } from 'kysely';

export class SqlUserStore implements UserStore {
  /** hasher — argon2 동시성 제한(T052 C). 운영 조립은 제한된 구현을 넣는다 */
  constructor(
    private readonly db: Kysely<DatabaseSchema>,
    private readonly hasher: PasswordHasher = unboundedPasswordHasher,
  ) {}

  async create({ email, password, name }: CreateUserInput): Promise<User> {
    const normalizedEmail = email.trim().toLowerCase();
    const existing = await this.db.selectFrom('users').select('id').where('email', '=', normalizedEmail).executeTakeFirst();
    if (existing) {
      throw new DomainError(DOMAIN_ERROR_CODES.EMAIL_TAKEN);
    }
    const user: User = { id: newId(), email: normalizedEmail, name };
    await this.db
      .insertInto('users')
      .values({ ...user, password_hash: await this.hasher.hash(password), sessions_valid_after: null })
      .execute();
    return user;
  }

  async verifyCredentials({ email, password }: { email: string; password: string }): Promise<User | null> {
    const row = await this.db
      .selectFrom('users')
      .select(['id', 'email', 'name', 'password_hash'])
      .where('email', '=', email.trim().toLowerCase())
      .executeTakeFirst();
    // 사용자가 없어도 더미 해시로 같은 비용의 검증을 수행한다(T051 타이밍 균일화)
    const valid = await verifyPasswordUniformly(password, row?.password_hash ?? null, this.hasher);
    return valid && row ? { id: row.id, email: row.email, name: row.name } : null;
  }

  async verifyPasswordById({ userId, password }: { userId: string; password: string }): Promise<boolean> {
    const row = await this.db.selectFrom('users').select('password_hash').where('id', '=', userId).executeTakeFirst();
    if (!row) return false;
    return this.hasher.verify(password, row.password_hash);
  }

  async updatePassword({ userId, newPassword }: { userId: string; newPassword: string }): Promise<void> {
    await this.db
      .updateTable('users')
      .set({ password_hash: await this.hasher.hash(newPassword) })
      .where('id', '=', userId)
      .execute();
  }

  async deleteById(userId: string): Promise<boolean> {
    // tasks·projects·sync_counters·refresh_tokens는 users FK on delete cascade로 함께 지워진다.
    const rows = await this.db.deleteFrom('users').where('id', '=', userId).returning('id').execute();
    return rows.length > 0;
  }

  async getSessionCutoff(userId: string): Promise<{ exists: boolean; validAfterSeconds: number | null }> {
    const row = await this.db.selectFrom('users').select('sessions_valid_after').where('id', '=', userId).executeTakeFirst();
    if (!row) return { exists: false, validAfterSeconds: null };
    const at = row.sessions_valid_after;
    return { exists: true, validAfterSeconds: at ? Math.floor(at.getTime() / 1000) : null };
  }

  async setSessionsValidAfter(userId: string, validAfterSeconds: number): Promise<void> {
    await this.db
      .updateTable('users')
      .set({ sessions_valid_after: new Date(validAfterSeconds * 1000) })
      .where('id', '=', userId)
      .execute();
  }
}

export class SqlRefreshTokenStore implements RefreshTokenStore {
  private readonly db: Kysely<DatabaseSchema>;
  private readonly idleTtlMs: number;
  private readonly absoluteTtlMs: number;

  constructor({ db, idleTtlMs, absoluteTtlMs }: { db: Kysely<DatabaseSchema>; idleTtlMs: number; absoluteTtlMs: number }) {
    this.db = db;
    this.idleTtlMs = idleTtlMs;
    this.absoluteTtlMs = absoluteTtlMs;
  }

  async issue(userId: string): Promise<RefreshToken> {
    const now = Date.now();
    const token: RefreshToken = {
      token: generateRefreshToken(),
      userId,
      sessionId: newId(),
      expiresAt: now + this.idleTtlMs,
      absoluteExpiresAt: now + this.absoluteTtlMs,
      sessionCreatedAt: now,
    };
    await this.db.insertInto('refresh_tokens').values(this.toRow(token)).execute();
    return token;
  }

  async rotate(token: string, hooks?: RotateHooks): Promise<RefreshToken | null> {
    const now = Date.now();
    const row = await this.db
      .selectFrom('refresh_tokens')
      .select(['user_id', 'session_id', 'expires_at', 'absolute_expires_at', 'superseded_at', 'session_created_at'])
      .where('token_hash', '=', hashRefreshToken(token))
      .executeTakeFirst();
    if (!row) return null;

    // 이미 회전된(supersede된) 토큰의 재제시 = 탈취 신호 → 세션 전체 무효화.
    if (row.superseded_at !== null) {
      await this.revokeSession(row.session_id);
      hooks?.onReuseDetected?.({ userId: row.user_id, sessionId: row.session_id });
      return null;
    }

    if (row.expires_at.getTime() <= now || row.absolute_expires_at.getTime() <= now) {
      await this.db.deleteFrom('refresh_tokens').where('token_hash', '=', hashRefreshToken(token)).execute();
      return null;
    }

    // idle는 슬라이딩(now+idle)하되 absolute 캡을 넘지 못한다. 세션은 유지.
    const next: RefreshToken = {
      token: generateRefreshToken(),
      userId: row.user_id,
      sessionId: row.session_id,
      expiresAt: Math.min(now + this.idleTtlMs, row.absolute_expires_at.getTime()),
      absoluteExpiresAt: row.absolute_expires_at.getTime(),
      sessionCreatedAt: row.session_created_at.getTime(),
    };
    // 옛 토큰 supersede 마킹 + 새 토큰 발급을 한 트랜잭션으로 — 회전은 원자적이어야 한다.
    // (옛 토큰은 지우지 않고 남겨 재사용 탐지에 쓰고, 만료 시 스윕이 청소한다.)
    await this.db.transaction().execute(async (tx) => {
      await tx
        .updateTable('refresh_tokens')
        .set({ superseded_at: new Date(now) })
        .where('token_hash', '=', hashRefreshToken(token))
        .execute();
      await tx.insertInto('refresh_tokens').values(this.toRow(next)).execute();
    });
    return next;
  }

  async revoke(token: string): Promise<void> {
    const row = await this.db
      .selectFrom('refresh_tokens')
      .select('session_id')
      .where('token_hash', '=', hashRefreshToken(token))
      .executeTakeFirst();
    if (row) await this.revokeSession(row.session_id);
  }

  async revokeAllForUser(userId: string): Promise<void> {
    // refresh_tokens_user_id 인덱스(옛 sessions_user_id)를 탄다.
    await this.db.deleteFrom('refresh_tokens').where('user_id', '=', userId).execute();
  }

  async isSessionLive(sessionId: string): Promise<boolean> {
    // 세션은 자기 리프레시 토큰으로 존재한다 — 폐기되면 행이 사라지고, absolute면 만료된다.
    const row = await this.db
      .selectFrom('refresh_tokens')
      .select('token_hash')
      .where('session_id', '=', sessionId)
      .where('absolute_expires_at', '>', new Date())
      .executeTakeFirst();
    return row !== undefined;
  }

  async deleteExpired(): Promise<number> {
    const now = new Date();
    // 드라이버별 affected-rows 보고 차이를 타지 않도록 RETURNING으로 직접 센다.
    const rows = await this.db
      .deleteFrom('refresh_tokens')
      .where((eb) => eb.or([eb('expires_at', '<=', now), eb('absolute_expires_at', '<=', now)]))
      .returning('token_hash')
      .execute();
    return rows.length;
  }

  private async revokeSession(sessionId: string): Promise<void> {
    await this.db.deleteFrom('refresh_tokens').where('session_id', '=', sessionId).execute();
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
