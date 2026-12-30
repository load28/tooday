import type { Kysely, Transaction } from 'kysely';
import { sql } from 'kysely';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

/*
 * 위치 근거(platform 유지): 현재 유일한 호출처는 task 어댑터이지만, 유저별 단조증가 seq 발급은
 * 도메인 무관한 델타 동기화 기반 설비다 — 기준 테이블 `sync_counters`도 platform/db/schema.ts에
 * 정의되고 발급 규약이 거기 못박혀 있다. 이 원리(스냅샷+seq+커서)는 태스크 공유 등 타 도메인으로
 * 재사용될 설계이므로(docs/task-sharing-architecture.md) platform에 둔다.
 */

/**
 * 동기화 seq 발급 하에 쓰기를 실행한다.
 *
 * 유저 단위 advisory lock으로 같은 유저의 쓰기를 직렬화한다 — seq 발급 순서와
 * 커밋 순서가 일치해야, 델타를 당기는 클라이언트가 "커서 사이에 낀 미커밋 행"을
 * 영영 놓치는 구멍이 안 생긴다. 잠금은 트랜잭션 커밋 시 자동 해제된다.
 * 사용자 행도 함께 잠근다. 계정 삭제는 사용자 행부터 지우므로, 쓰기가 다른 행부터 잠그면 서로 기다린다(T341).
 * 같은 Pod의 쓰기는 연결을 빌리기 전에 차례를 기다린다(`userWriteTurns`, T284). 그래서 잠금을 기다리며 연결을 쥐는 쓰기는 유저마다 Pod에 하나다.
 */
export async function withUserSyncLock<T>(
  db: RequestDatabase,
  userId: string,
  fn: (trx: Transaction<DatabaseSchema>, issueSeq: () => Promise<number>) => Promise<T>,
): Promise<T> {
  return db.userWriteTurns.run(userId, () =>
    db.transaction().execute(async (trx) => {
      const { rows } = await sql`
        select pg_advisory_xact_lock(hashtext(${userId})) from users where id = ${userId} for key share
      `.execute(trx);
      if (rows.length === 0) throw new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED);
      return fn(trx, () => nextSyncSeq(trx, userId));
    }),
  );
}

export function withUserSyncSeq<T>(
  db: RequestDatabase,
  userId: string,
  fn: (trx: Transaction<DatabaseSchema>, seq: number) => Promise<T>,
): Promise<T> {
  return withUserSyncLock(db, userId, async (trx, issueSeq) => fn(trx, await issueSeq()));
}

async function nextSyncSeq(trx: Transaction<DatabaseSchema>, userId: string): Promise<number> {
  const { rows } = await sql<{ seq: number }>`
    insert into sync_counters (user_id, seq) values (${userId}, 1)
    on conflict (user_id) do update set seq = sync_counters.seq + 1
    returning seq
  `.execute(trx);
  const seq = rows[0]?.seq;
  if (seq === undefined) throw new Error('sync seq 발급 실패');
  return seq;
}

/** 유저의 현재 seq — 클라이언트 초기 커서. 카운터 행이 없으면(쓰기 전) 0 */
export async function currentSyncSeq(db: Kysely<DatabaseSchema>, userId: string): Promise<number> {
  const row = await db.selectFrom('sync_counters').select('seq').where('user_id', '=', userId).executeTakeFirst();
  return row?.seq ?? 0;
}

/**
 * 델타 커서 유효성 (T052 C) — 정리된 tombstone의 최대 seq보다 이른 커서는 지워진 삭제를 놓친다.
 * 0은 "아무것도 없음"에서 시작하는 첫 동기화라 놓칠 삭제가 없으므로 허용한다.
 */
export function isSyncCursorExpired(cursor: number, prunedSeq: number): boolean {
  return cursor > 0 && cursor < prunedSeq;
}

export function syncPageEnd(seqs: readonly number[], limit: number): number | undefined {
  const distinct = [...new Set(seqs)].sort((a, b) => a - b);
  return distinct.length > limit ? distinct[limit - 1] : undefined;
}

export async function syncSeqs(db: Kysely<DatabaseSchema>, userId: string): Promise<{ currentSeq: number; prunedSeq: number }> {
  const row = await db
    .selectFrom('users')
    .leftJoin('sync_counters', 'sync_counters.user_id', 'users.id')
    .select(['sync_counters.seq as currentSeq', 'users.sync_pruned_seq as prunedSeq'])
    .where('users.id', '=', userId)
    .executeTakeFirst();
  return { currentSeq: row?.currentSeq ?? 0, prunedSeq: row?.prunedSeq ?? 0 };
}
