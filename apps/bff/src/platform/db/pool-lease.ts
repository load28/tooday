import type { PostgresCursor, PostgresPool, PostgresPoolClient, PostgresQueryResult } from 'kysely';
import type { Logger } from '#bff/platform/logging';
import { withTimeout } from '#bff/platform/timeout';

export class DatabaseResponseTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`database did not answer within ${timeoutMs}ms`);
    this.name = 'DatabaseResponseTimeoutError';
  }
}

/** PostgreSQL 문서 "Message Severity Levels": FATAL은 그 세션을, PANIC은 모든 세션을 끝낸다. */
const SESSION_ENDING_SEVERITIES: ReadonlySet<string> = new Set(['FATAL', 'PANIC']);

function endsSession(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'severity' in error &&
    typeof error.severity === 'string' &&
    SESSION_ENDING_SEVERITIES.has(error.severity)
  );
}

interface LeaseOptions {
  /** 쿼리 하나의 응답을 기다리는 상한(ms). null이면 상한 없이 기다린다. */
  responseTimeoutMs: number | null;
  logger: Logger;
}

/**
 * 빌려 준 연결 하나 — 응답이 상한을 넘기거나 세션을 끝내는 오류를 받으면 그 오류를 원인으로 기억한다.
 * 망가진 연결은 다음 쿼리를 보내지 않고 같은 원인 오류로 거절하며, 반납 때 풀이 버린다.
 * 같은 오류로 거절하는 것은 트랜잭션의 rollback처럼 뒤따르는 쿼리의 실패가 호출자에게 원래 원인을 가리지 않게 하기 위해서다.
 */
function lease(client: PostgresPoolClient, { responseTimeoutMs, logger }: LeaseOptions): PostgresPoolClient {
  let brokenBy: { cause: unknown } | null = null;

  async function send<R>(sql: string, parameters: ReadonlyArray<unknown>): Promise<PostgresQueryResult<R>> {
    if (brokenBy) throw brokenBy.cause;
    const pending = client.query<R>(sql, parameters);
    try {
      return responseTimeoutMs === null
        ? await pending
        : await withTimeout(pending, responseTimeoutMs, () => new DatabaseResponseTimeoutError(responseTimeoutMs));
    } catch (error) {
      if (error instanceof DatabaseResponseTimeoutError) {
        brokenBy = { cause: error };
        logger.warn('database_query_timeout', { timeoutMs: error.timeoutMs });
      } else if (endsSession(error)) {
        brokenBy = { cause: error };
      }
      throw error;
    }
  }

  function query<R>(sql: string, parameters: ReadonlyArray<unknown>): Promise<PostgresQueryResult<R>>;
  function query<R>(cursor: PostgresCursor<R>): PostgresCursor<R>;
  function query<R>(
    target: string | PostgresCursor<R>,
    parameters: ReadonlyArray<unknown> = [],
  ): Promise<PostgresQueryResult<R>> | PostgresCursor<R> {
    if (typeof target !== 'string') {
      throw new Error('cursor queries do not go through the response timeout; add cursor reads to the lease before using them');
    }
    return send<R>(target, parameters);
  }

  return {
    get processID() {
      return client.processID;
    },
    query,
    release: (destroy?: boolean) => client.release(Boolean(destroy) || brokenBy !== null),
  };
}

/**
 * T182: 빌려 간 연결은 풀이 손쓸 수 없다. 응답이 오지 않으면 쿼리가 끝나지 않아 반납도 없고, 그 연결은 풀 슬롯을 영구히 쥔다.
 * 쿼리가 세션을 끝내는 오류(서버 재시작·`pg_terminate_backend`)를 받아도, 소켓이 닫힌 것을 보기 전에 반납되면 풀로 돌아가 다음 요청 하나를 실패시킨다.
 * 풀이 내주는 연결마다 응답 상한을 걸고, 두 경우 모두 그 연결을 반납 때 버린다(`release(true)`).
 * 그 밖의 오류(제약 위반·`statement_timeout` 등)는 세션이 살아 있으므로 연결을 풀로 돌려보낸다.
 */
export function leasingPool(pool: PostgresPool, options: LeaseOptions): PostgresPool {
  return {
    Client: pool.Client,
    options: pool.options,
    end: () => pool.end(),
    connect: async () => lease(await pool.connect(), options),
  };
}
