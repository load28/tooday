import { type Kysely, type KyselyPlugin, sql } from 'kysely';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import type { JobRunner } from '#bff/platform/periodic-job';

/**
 * 주기 작업·마이그레이션 잠금의 advisory lock 네임스페이스(T059, T175). 두 정수 키 형식을 써서 사용자별 쓰기 잠금
 * (`pg_advisory_xact_lock(hashtext(userId))`, 단일 bigint 키)과 키 공간이 겹치지 않게 한다.
 */
export const JOB_LOCK_NAMESPACE = 7001;

export type JobLockResult<T> = { ran: true; value: T } | { ran: false };

export async function tryJobLock(conn: Kysely<DatabaseSchema>, name: string): Promise<boolean> {
  const { rows } = await sql<{ locked: boolean }>`
    select pg_try_advisory_lock(${JOB_LOCK_NAMESPACE}, hashtext(${name})) as locked
  `.execute(conn);
  return rows[0]?.locked === true;
}

export async function releaseJobLock(conn: Kysely<DatabaseSchema>, name: string): Promise<void> {
  await sql`select pg_advisory_unlock(${JOB_LOCK_NAMESPACE}, hashtext(${name}))`.execute(conn);
}

/**
 * 여러 Pod 중 한 곳에서만 작업을 돌린다(T059). 풀에서 연결 하나를 예약해 세션 advisory lock을 시도하고,
 * 잡으면 그 연결을 작업에 건네 돌린 뒤 푼다. 못 잡으면(다른 Pod가 실행 중) 건너뛴다.
 * 세션이 끝나면 PostgreSQL이 잠금을 자동으로 푼다. 프로세스가 죽으면 커널이 연결을 닫고 서버는 다음 소켓 읽기(도는 문장이 끝난 뒤)에서 세션을 끝낸다.
 * 노드·네트워크가 사라져 닫는 패킷이 없으면 서버 소켓의 keepalive와 `tcp_user_timeout`(`DEAD_CLIENT_DETECTION`, postgres.ts)이 약 60초 뒤 연결을 끊는다.
 * 그 연결에서 문장이 도는 중이었으면 그 문장이 `statement_timeout`으로 끝난 뒤 약 60초가 걸린다.
 */
export function withJobLock<T>(
  db: Kysely<DatabaseSchema>,
  name: string,
  work: (conn: Kysely<DatabaseSchema>) => Promise<T>,
): Promise<JobLockResult<T>> {
  return db.connection().execute(async (conn) => {
    if (!(await tryJobLock(conn, name))) return { ran: false } as const;
    let value: T;
    try {
      value = await work(conn);
    } catch (error) {
      await releaseJobLock(conn, name).catch(() => {});
      throw error;
    }
    await releaseJobLock(conn, name);
    return { ran: true, value } as const;
  });
}

function refuseQueriesAfter(stopping: AbortSignal): KyselyPlugin {
  return {
    transformQuery: ({ node }) => {
      stopping.throwIfAborted();
      return node;
    },
    transformResult: async ({ result }) => result,
  };
}

/** 주기 작업 실행기 — `withJobLock`으로 감싸 한 Pod에서만 돌린다. 잠금을 못 잡으면 조용히 건너뛴다. */
export function lockedJobRunner<T>(db: Kysely<DatabaseSchema>, toolOn: (conn: Kysely<DatabaseSchema>) => T): JobRunner<T> {
  return async (name, work, stopping) => {
    await withJobLock(db, name, (conn) => work(toolOn(conn.withPlugin(refuseQueriesAfter(stopping)))));
  };
}
