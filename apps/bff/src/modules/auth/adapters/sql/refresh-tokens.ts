import { type Kysely, type Selectable, sql, type Transaction } from 'kysely';
import type { RefreshToken, RefreshTokenStore, RotateOptions } from '#bff/modules/auth/ports';
import {
  deriveSuccessorToken,
  hashRefreshToken,
  isRefreshTokenExpired,
  newChildRefreshToken,
  newSessionRefreshToken,
  newSuccessorToken,
  rotatedRefreshToken,
  sessionIdOfToken,
} from '#bff/modules/auth/refresh-token';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

/**
 * T063: 이어진 세션 단위 트랜잭션 잠금. 앱 세션과 그에 딸린 웹 세션은 앱 세션의 id로 함께 잠근다(T416). 두 정수 키 형식으로 사용자별 쓰기 잠금(단일 bigint)·주기 작업 잠금(7001)과 키 공간을 나눈다.
 * 그 세션의 사용자 행도 함께 잠근다. 계정 삭제는 사용자 행부터 지우므로, 토큰부터 잠그면 서로 기다린다(T341).
 */
const SESSION_LOCK_NAMESPACE = 7002;

interface SessionRef {
  sessionId: string;
  parentSessionId: string | null;
}

function rootSessionId({ sessionId, parentSessionId }: SessionRef): string {
  return parentSessionId ?? sessionId;
}

async function lockSession(tx: Transaction<DatabaseSchema>, session: SessionRef): Promise<boolean> {
  const { rows } = await sql`
    select pg_advisory_xact_lock(${SESSION_LOCK_NAMESPACE}, hashtext(${rootSessionId(session)})) from users
    where id = (select user_id from refresh_tokens where session_id = ${session.sessionId} limit 1)
    for key share
  `.execute(tx);
  return rows.length > 0;
}

async function deleteSession(tx: Transaction<DatabaseSchema>, sessionId: string): Promise<void> {
  await tx
    .deleteFrom('refresh_tokens')
    .where((eb) => eb.or([eb('session_id', '=', sessionId), eb('parent_session_id', '=', sessionId)]))
    .execute();
}

type RefreshTokenRow = Selectable<DatabaseSchema['refresh_tokens']>;

function toRefreshToken(token: string, row: RefreshTokenRow): RefreshToken {
  return {
    token,
    userId: row.user_id,
    sessionId: row.session_id,
    parentSessionId: row.parent_session_id,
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

  async issueChild(parentSessionId: string): Promise<RefreshToken | null> {
    return this.db.transaction().execute(async (tx) => {
      if (!(await lockSession(tx, { sessionId: parentSessionId, parentSessionId: null }))) return null;
      const now = Date.now();
      const parent = await this.findCurrent(tx, parentSessionId, now);
      if (!parent || parent.parent_session_id !== null) return null;
      const child = newChildRefreshToken({
        parent: {
          userId: parent.user_id,
          sessionId: parent.session_id,
          absoluteExpiresAt: parent.absolute_expires_at.getTime(),
          sessionCreatedAt: parent.session_created_at.getTime(),
        },
        now,
        idleTtlMs: this.idleTtlMs,
      });
      await tx.deleteFrom('refresh_tokens').where('parent_session_id', '=', parentSessionId).execute();
      await tx.insertInto('refresh_tokens').values(this.toRow(child)).execute();
      return child;
    });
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
    const session = await this.findSession(token);
    if (!session) return null;
    const { sessionId, parentSessionId } = session;

    let reuse: { userId: string; sessionId: string } | null = null;
    const renewed = await this.db.transaction().execute(async (tx) => {
      if (!(await lockSession(tx, session))) return null;
      const now = Date.now();
      if (parentSessionId !== null && !(await this.findCurrent(tx, parentSessionId, now))) {
        await deleteSession(tx, sessionId);
        return null;
      }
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
        await deleteSession(tx, sessionId);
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
    const session = await this.findSession(token);
    if (session) await this.revokeSession(session, rootSessionId(session));
  }

  async revokeAllForUser(userId: string): Promise<void> {
    // refresh_tokens_user_id 인덱스(옛 sessions_user_id)를 탄다.
    const sessions = await this.db
      .selectFrom('refresh_tokens')
      .select(['session_id as sessionId', 'parent_session_id as parentSessionId'])
      .distinct()
      .where('user_id', '=', userId)
      .execute();
    for (const session of sessions) {
      await this.revokeSession(session, session.sessionId);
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

  private async findSession(token: string): Promise<SessionRef | null> {
    const sessions = this.db
      .selectFrom('refresh_tokens')
      .select(['session_id as sessionId', 'parent_session_id as parentSessionId'])
      .limit(1);
    const recorded = await sessions.where('token_hash', '=', hashRefreshToken(token)).executeTakeFirst();
    if (recorded) return recorded;
    const sessionId = sessionIdOfToken(token);
    if (sessionId === null) return null;
    return (await sessions.where('session_id', '=', sessionId).executeTakeFirst()) ?? null;
  }

  private async revokeSession(session: SessionRef, endedSessionId: string): Promise<void> {
    // T063: 회전과 같은 세션 잠금 — 진행 중인 회전이 끝난 뒤 그 새 토큰까지 함께 지운다.
    await this.db.transaction().execute(async (tx) => {
      if (!(await lockSession(tx, session))) return;
      await deleteSession(tx, endedSessionId);
    });
  }

  private toRow(token: RefreshToken) {
    return {
      token_hash: hashRefreshToken(token.token),
      user_id: token.userId,
      session_id: token.sessionId,
      parent_session_id: token.parentSessionId,
      expires_at: new Date(token.expiresAt),
      absolute_expires_at: new Date(token.absoluteExpiresAt),
      superseded_at: null,
      session_created_at: new Date(token.sessionCreatedAt),
    };
  }
}
