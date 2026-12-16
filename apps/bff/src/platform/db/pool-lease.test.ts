import { describe, expect, it } from 'bun:test';
import type { PostgresCursor, PostgresPool, PostgresPoolClient, PostgresQueryResult } from 'kysely';
import pg from 'pg';
import { DatabaseResponseTimeoutError, leasingPool } from '#bff/platform/db/pool-lease';
import type { Logger } from '#bff/platform/logging';
import { rejectionOf, silentLogger } from '#bff/platform/testing';

const OK: PostgresQueryResult<unknown> = { command: 'SELECT', rowCount: 1, rows: [{ ok: 1 }] };

/** 쿼리마다 정해 둔 결과를 돌려주는 가짜 클라이언트 — 보낸 쿼리와 반납 인자를 기록한다. */
function fakeClient(answers: Array<() => Promise<PostgresQueryResult<unknown>>>) {
  const sent: string[] = [];
  const releases: Array<boolean | undefined> = [];
  function query<R>(sql: string, parameters: ReadonlyArray<unknown>): Promise<PostgresQueryResult<R>>;
  function query<R>(cursor: PostgresCursor<R>): PostgresCursor<R>;
  function query(target: string | PostgresCursor<unknown>): Promise<PostgresQueryResult<unknown>> | PostgresCursor<unknown> {
    if (typeof target !== 'string') throw new Error('the fake client takes no cursors');
    sent.push(target);
    const answer = answers.shift();
    if (!answer) throw new Error(`no answer prepared for ${target}`);
    return answer();
  }
  const client: PostgresPoolClient = {
    processID: 4242,
    query,
    release: (destroy?: boolean) => void releases.push(destroy),
  };
  return { client, sent, releases };
}

function poolOf(client: PostgresPoolClient): PostgresPool {
  return { options: {}, end: async () => {}, connect: async () => client };
}

function recordingLogger() {
  const warnings: Array<{ message: string; fields?: Record<string, unknown> }> = [];
  const logger: Logger = { info: () => {}, error: () => {}, warn: (message, fields) => warnings.push({ message, fields }) };
  return { logger, warnings };
}

const never = () => new Promise<PostgresQueryResult<unknown>>(() => {});

function serverError(severity: string, code: string): Error & { severity: string; code: string } {
  return Object.assign(new Error(`${severity} ${code}`), { severity, code });
}

describe('leasingPool — 응답 상한', () => {
  it('상한 안에 응답이 없으면 그 쿼리를 실패시키고, 다음 쿼리는 보내지 않으며, 반납 때 연결을 버린다', async () => {
    const { client, sent, releases } = fakeClient([never]);
    const { logger, warnings } = recordingLogger();
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: 20, logger }).connect();

    const failure = await rejectionOf(lease.query('select pg_sleep(60)', []));
    expect(failure).toBeInstanceOf(DatabaseResponseTimeoutError);
    expect((failure as DatabaseResponseTimeoutError).timeoutMs).toBe(20);
    expect(warnings).toEqual([{ message: 'database_query_timeout', fields: { timeoutMs: 20 } }]);

    const next = await rejectionOf(lease.query('select 1', []));
    expect((next as Error).message).toBe('database connection is broken and will be discarded on release');
    expect(sent).toEqual(['select pg_sleep(60)']);

    lease.release();
    expect(releases).toEqual([true]);
  });

  it('상한을 넘긴 뒤 원래 쿼리가 거절돼도(반납 때 연결이 닫힘) 처리되지 않은 거절로 새지 않는다', async () => {
    let failOriginal: (error: Error) => void = () => {};
    const original = () => new Promise<PostgresQueryResult<unknown>>((_, reject) => (failOriginal = reject));
    const { client } = fakeClient([original]);
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: 20, logger: silentLogger }).connect();
    const unhandled: unknown[] = [];
    const collect = (reason: unknown) => void unhandled.push(reason);
    process.on('unhandledRejection', collect);
    try {
      expect(await rejectionOf(lease.query('select pg_sleep(60)', []))).toBeInstanceOf(DatabaseResponseTimeoutError);
      lease.release();
      failOriginal(new Error('Connection terminated'));
      await Bun.sleep(10);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', collect);
    }
  });

  it('상한 안에 응답하면 결과를 그대로 돌려주고 연결을 풀로 돌려보낸다', async () => {
    const { client, releases } = fakeClient([async () => OK]);
    const { logger, warnings } = recordingLogger();
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: 1_000, logger }).connect();

    expect(await lease.query('select 1', [])).toBe(OK);
    lease.release();
    expect(releases).toEqual([false]);
    expect(warnings).toEqual([]);
  });

  it('상한이 null이면 응답을 끝없이 기다리고 연결을 망가짐으로 표시하지 않는다', async () => {
    const { client, releases } = fakeClient([never]);
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: null, logger: silentLogger }).connect();

    const outcome = await Promise.race([
      lease.query('select pg_sleep(60)', []).then(
        () => 'answered',
        () => 'rejected',
      ),
      Bun.sleep(50).then(() => 'still waiting'),
    ]);
    expect(outcome).toBe('still waiting');
    lease.release();
    expect(releases).toEqual([false]);
  });
});

describe('leasingPool — 서버 오류', () => {
  it.each(['FATAL', 'PANIC'])(
    'severity %s(세션 종료)를 받으면 같은 오류를 던지고, 다음 쿼리는 보내지 않으며, 반납 때 버린다',
    async (severity) => {
      const error = serverError(severity, '57P01');
      const { client, sent, releases } = fakeClient([() => Promise.reject(error)]);
      const lease = await leasingPool(poolOf(client), { responseTimeoutMs: 1_000, logger: silentLogger }).connect();

      expect(await rejectionOf(lease.query('select pg_sleep(60)', []))).toBe(error);
      expect(await rejectionOf(lease.query('select 1', []))).toBeInstanceOf(Error);
      expect(sent).toEqual(['select pg_sleep(60)']);

      lease.release();
      expect(releases).toEqual([true]);
    },
  );

  it('응답 상한이 없어도(마이그레이션 연결) 세션 종료 오류를 받은 연결은 반납 때 버린다', async () => {
    const error = serverError('FATAL', '57P01');
    const { client, sent, releases } = fakeClient([() => Promise.reject(error)]);
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: null, logger: silentLogger }).connect();

    expect(await rejectionOf(lease.query('create index concurrently i on t (c)', []))).toBe(error);
    expect(await rejectionOf(lease.query('select 1', []))).toBeInstanceOf(Error);
    expect(sent).toEqual(['create index concurrently i on t (c)']);

    lease.release();
    expect(releases).toEqual([true]);
  });

  it('severity ERROR(세션은 살아 있음)는 연결을 그대로 쓰고 풀로 돌려보낸다', async () => {
    const error = serverError('ERROR', '23505');
    const { client, sent, releases } = fakeClient([() => Promise.reject(error), async () => OK]);
    const { logger, warnings } = recordingLogger();
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: 1_000, logger }).connect();

    expect(await rejectionOf(lease.query('insert into t values (1)', []))).toBe(error);
    expect(await lease.query('select 1', [])).toBe(OK);
    expect(sent).toEqual(['insert into t values (1)', 'select 1']);

    lease.release();
    expect(releases).toEqual([false]);
    expect(warnings).toEqual([]);
  });

  it('호출자가 버리라고 하면 망가지지 않은 연결도 버린다', async () => {
    const { client, releases } = fakeClient([]);
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: 1_000, logger: silentLogger }).connect();
    lease.release(true);
    expect(releases).toEqual([true]);
  });
});

describe('leasingPool — 그 밖의 계약', () => {
  it('커서 쿼리는 상한을 거치지 않으므로 보내지 않고 거절한다', async () => {
    const { client, sent } = fakeClient([]);
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: 1_000, logger: silentLogger }).connect();
    const cursor: PostgresCursor<unknown> = { read: async () => [], close: async () => {} };
    expect(() => lease.query(cursor)).toThrow('cursor queries do not go through the response timeout');
    expect(sent).toEqual([]);
  });

  it('pid는 빌려 준 클라이언트의 것을 그대로 읽는다(Kysely 취소가 쓴다)', async () => {
    const { client } = fakeClient([]);
    const lease = await leasingPool(poolOf(client), { responseTimeoutMs: 1_000, logger: silentLogger }).connect();
    expect(lease.processID).toBe(4242);
  });

  it('풀 설정·제어 클라이언트·종료는 감싼 풀의 것을 그대로 쓴다', async () => {
    let ended = 0;
    const options = { max: 3 };
    const pool: PostgresPool = {
      Client: pg.Client,
      options,
      end: async () => void ended++,
      connect: async () => fakeClient([]).client,
    };
    const leasing = leasingPool(pool, { responseTimeoutMs: 1_000, logger: silentLogger });
    expect(leasing.options).toBe(options);
    expect(leasing.Client).toBe(pg.Client);
    await leasing.end();
    expect(ended).toBe(1);
  });
});
