import type { Transaction } from 'kysely';
import { assertReplayable } from '#bff/modules/task/create-replay';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { withUserSyncLock } from '#bff/platform/db/sync';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { newId } from '#bff/platform/ids';
import { orderKeyAfter } from '#bff/platform/ordering';

/**
 * 사용자별 쿼터 검사(T051 C). withUserSyncLock의 유저 advisory lock 안에서 호출되므로
 * 같은 유저의 동시 생성이 검사와 삽입 사이에 끼어들 수 없다 — 경합으로 상한을 넘지 않는다.
 */
async function assertBelowQuota(
  trx: Transaction<DatabaseSchema>,
  table: 'tasks' | 'projects',
  userId: string,
  quota: number,
): Promise<void> {
  const { count } = await trx
    .selectFrom(table)
    .select((eb) => eb.fn.countAll().as('count'))
    .where('user_id', '=', userId)
    .where('deleted_at', 'is', null)
    .executeTakeFirstOrThrow();
  if (Number(count) >= quota) {
    throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);
  }
}

async function lastPosition(
  trx: Transaction<DatabaseSchema>,
  table: 'tasks' | 'projects',
  userId: string,
): Promise<string | null> {
  const last = await trx
    .selectFrom(table)
    .select('position')
    .where('user_id', '=', userId)
    .orderBy('position', 'desc')
    .limit(1)
    .executeTakeFirst();
  return last?.position ?? null;
}

const NOT_FOUND = {
  tasks: DOMAIN_ERROR_CODES.TASK_NOT_FOUND,
  projects: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND,
} as const;

interface NewRowColumns {
  id: string;
  user_id: string;
  position: string;
  sync_seq: number;
  deleted_at: null;
}

interface CreateRowInput<Row> {
  table: 'tasks' | 'projects';
  userId: string;
  id: string | undefined;
  quota: number;
  find(trx: Transaction<DatabaseSchema>, id: string): Promise<(Row & { user_id: string; deleted_at: Date | null }) | undefined>;
  insert(trx: Transaction<DatabaseSchema>, columns: NewRowColumns): Promise<Row | undefined>;
}

export function createRow<Row>(
  db: RequestDatabase,
  { table, userId, id, quota, find, insert }: CreateRowInput<Row>,
): Promise<Row> {
  const notFound = NOT_FOUND[table];
  return withUserSyncLock(db, userId, async (trx, issueSeq) => {
    // T066: 같은 클라이언트 ID의 재시도면 살아 있는 기존 행을 돌려준다(사용자 잠금 안이라 동시 재시도도 한 행).
    const existing = id === undefined ? undefined : await find(trx, id);
    if (existing) {
      assertReplayable({ userId: existing.user_id, deleted: existing.deleted_at !== null }, { userId, notFound });
      return existing;
    }
    await assertBelowQuota(trx, table, userId, quota);
    const last = await lastPosition(trx, table, userId);
    const seq = await issueSeq();
    const inserted = await insert(trx, {
      id: id ?? newId(),
      user_id: userId,
      position: orderKeyAfter(last),
      sync_seq: seq,
      deleted_at: null,
    });
    if (!inserted) throw new DomainError(notFound);
    return inserted;
  });
}
