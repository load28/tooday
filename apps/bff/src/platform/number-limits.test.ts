import { describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import type { PgTimeoutsConfig } from '#bff/platform/config/database';
import { createPostgresDatabase } from '#bff/platform/db/postgres';
import { pgAppTestUrl, testDatabase } from '#bff/platform/db/testing';
import { REQUEST_BODY_BYTES, SAFE_INTEGER, TCP_PORT, TIMER_MS, TIMER_SECONDS } from '#bff/platform/number-limits';
import { RedisRateLimiter } from '#bff/platform/rate-limit/redis';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { silentLogger } from '#bff/platform/testing';

async function statusLineFor(contentLength: number): Promise<string> {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok') });
  const answered = Promise.withResolvers<string>();
  const socket = await Bun.connect({
    hostname: '127.0.0.1',
    port: server.port ?? 0,
    socket: { data: (_, chunk) => answered.resolve(chunk.toString()) },
  });
  socket.write(`POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: ${contentLength}\r\n\r\n`);
  try {
    return (await answered.promise).split('\r\n')[0] ?? '';
  } finally {
    socket.end();
    await server.stop(true);
  }
}

describe('상한은 값이 닿는 곳이 실제로 받는 끝이다 (T323)', () => {
  it('타이머: 상한은 기다리고, 하나 넘으면 바로 울린다', async () => {
    const firesSoon = (ms: number) =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(true), ms);
        setTimeout(() => {
          clearTimeout(timer);
          resolve(false);
        }, 50);
      });
    expect([await firesSoon(TIMER_MS.value), await firesSoon(TIMER_MS.value + 1)]).toEqual([false, true]);
  });

  it('포트: 하나 넘으면 서버가 뜨지 않는다', () => {
    expect(() => Bun.serve({ port: TCP_PORT.value + 1, fetch: () => new Response() })).toThrow(RangeError);
  });

  it('요청 본문: 상한은 앱에 닿고, 하나 넘으면 Bun이 413으로 끊는다', async () => {
    expect(await statusLineFor(REQUEST_BODY_BYTES.value)).toBe('HTTP/1.1 200 OK');
    expect(await statusLineFor(REQUEST_BODY_BYTES.value + 1)).toStartWith('HTTP/1.1 413');
  });

  describe('PostgreSQL', () => {
    const LONGEST: PgTimeoutsConfig = {
      statementTimeoutMs: TIMER_MS.value,
      idleInTransactionTimeoutMs: TIMER_MS.value,
      connectTimeoutMs: TIMER_MS.value,
      queryResponseTimeoutMs: TIMER_MS.value,
      idleTimeoutMs: TIMER_MS.value,
      maxLifetimeSeconds: TIMER_SECONDS.value,
    };

    async function connectionsUsed(timeouts: PgTimeoutsConfig): Promise<number> {
      await testDatabase();
      const db = createPostgresDatabase({ url: pgAppTestUrl, poolSize: 1, timeouts, logger: silentLogger });
      const pids = new Set<number>();
      try {
        for (let i = 0; i < 3; i++) {
          const { rows } = await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(db);
          for (const { pid } of rows) pids.add(pid);
          await Bun.sleep(20);
        }
        return pids.size;
      } finally {
        await db.destroy();
      }
    }

    it('모든 시간이 상한이어도 연결 하나로 답한다', async () => {
      expect(await connectionsUsed(LONGEST)).toBe(1);
    });

    it.each([
      ['statementTimeoutMs', 'statement_timeout'],
      ['idleInTransactionTimeoutMs', 'idle_in_transaction_session_timeout'],
    ] as const)('%s가 하나 넘으면 서버가 %s를 이유로 연결을 거절한다', async (name, parameter) => {
      await expect(connectionsUsed({ ...LONGEST, [name]: TIMER_MS.value + 1 })).rejects.toThrow(`"${parameter}"`);
    });
  });
});

describe('따로 상한이 없는 곳은 셀 수 있는 가장 큰 정수도 받는다 (T323)', () => {
  it('종료 때의 기다림(Bun.sleep)은 바로 끝나지 않는다', async () => {
    const first = await Promise.race([Bun.sleep(SAFE_INTEGER.value).then(() => 'woke'), Bun.sleep(50).then(() => 'waiting')]);
    expect(first).toBe('waiting');
  });

  it.skipIf(!redisTestUrl)('Redis의 레이트 리밋 창', async () => {
    const limiter = new RedisRateLimiter(await testRedis());
    expect(await limiter.hit('t323', 1, SAFE_INTEGER.value)).toEqual({ allowed: true, retryAfterMs: 0 });
    const denied = await limiter.hit('t323', 1, SAFE_INTEGER.value);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(SAFE_INTEGER.value - 60_000);
  });
});
