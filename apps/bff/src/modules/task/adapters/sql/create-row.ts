import type { Transaction } from 'kysely';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

/**
 * 사용자별 쿼터 검사(T051 C). withUserSyncLock의 유저 advisory lock 안에서 호출되므로
 * 같은 유저의 동시 생성이 검사와 삽입 사이에 끼어들 수 없다 — 경합으로 상한을 넘지 않는다.
 */
export async function assertBelowQuota(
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

export async function lastPosition(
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
