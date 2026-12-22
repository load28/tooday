import { afterEach, describe, expect, it } from 'bun:test';
import { assertRedisCredentials } from '#bff/platform/redis/credentials';
import { redisTestUrl } from '#bff/platform/redis/testing';
import { rejectionOf } from '#bff/platform/testing';

const servers: { stop(closeActive?: boolean): void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function redisAnswering(reply: string): string {
  const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: (socket) => void socket.write(reply) } });
  servers.push(server);
  return `redis://:token@127.0.0.1:${server.port}`;
}

async function check(url: string | null, timeoutMs = 500) {
  const warnings: unknown[] = [];
  const outcome = await assertRedisCredentials(url, {
    logger: { warn: (event, fields) => void warnings.push([event, fields?.message]) },
    timeoutMs,
  }).then(
    () => 'passed',
    (error: Error) => error.message,
  );
  return { outcome, warnings };
}

describe('기동할 때 Redis의 인증 확인', () => {
  it.each([
    'WRONGPASS invalid username-password pair or user is disabled.',
    'NOAUTH HELLO must be called with the client already authenticated',
  ])('Redis가 %s로 거절하면 그 이유로 실패한다', async (reply) => {
    expect(await check(redisAnswering(`-${reply}\r\n`))).toEqual({
      outcome: `Redis가 REDIS_URL의 계정이나 비밀번호를 거절했다: ${reply}`,
      warnings: [],
    });
  });

  it.each([
    'ERR max number of clients reached',
    'LOADING Redis is loading the dataset in memory',
    'MASTERDOWN Link with MASTER is down',
  ])('Redis가 %s로 답하면 확인하지 못했다고 남기고 지나간다', async (reply) => {
    expect(await check(redisAnswering(`-${reply}\r\n`))).toEqual({
      outcome: 'passed',
      warnings: [['redis_credentials_unverified', reply]],
    });
  });

  it('Redis에 붙지 못하거나 답이 없으면 제한 시간까지만 기다리고 지나간다', async () => {
    const timedOut = { outcome: 'passed', warnings: [['redis_credentials_unverified', 'redis ping timeout (500ms)']] };
    expect(await check('redis://:token@127.0.0.1:1')).toEqual(timedOut);
    expect(await check(redisAnswering(''))).toEqual(timedOut);
  });

  it('REDIS_URL이 없으면 확인하지 않는다', async () => {
    expect(await check(null)).toEqual({ outcome: 'passed', warnings: [] });
  });
});

describe.skipIf(!redisTestUrl)('기동할 때 Redis의 인증 확인 — 실제 Redis', () => {
  it('맞는 주소는 지나가고, 없는 계정은 거절된다', async () => {
    const url = new URL(redisTestUrl ?? '');
    expect(await check(url.href, 5_000)).toEqual({ outcome: 'passed', warnings: [] });
    url.username = 'nobody';
    url.password = 'wrong';
    const error = (await rejectionOf(assertRedisCredentials(url.href, { logger: { warn: () => {} } }))) as Error;
    expect(error.message).toContain('WRONGPASS');
  });
});
