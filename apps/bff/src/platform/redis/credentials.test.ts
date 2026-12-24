import { afterEach, describe, expect, it } from 'bun:test';
import { assertRedisCredentials } from '#bff/platform/redis/credentials';
import { redisTestUrl, startFreezableProxy } from '#bff/platform/redis/testing';

const servers: { stop(closeActive?: boolean): void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function redisAnswering(reply: string, { dropsFirst = 0 } = {}) {
  let accepted = 0;
  const closed = Promise.withResolvers<void>();
  const server = Bun.listen({
    hostname: '127.0.0.1',
    port: 0,
    socket: {
      open() {
        accepted += 1;
      },
      data(socket) {
        if (accepted <= dropsFirst) socket.end();
        else socket.write(reply);
      },
      close() {
        closed.resolve();
      },
    },
  });
  servers.push(server);
  return { url: `redis://:token@127.0.0.1:${server.port}`, closed: closed.promise };
}

async function check(redisUrl: string | null, timeoutMs = 5_000) {
  const warnings: unknown[] = [];
  const outcome = await assertRedisCredentials(
    { redisUrl },
    {
      logger: { warn: (event, fields) => void warnings.push([event, fields?.message]) },
      timeoutMs,
    },
  ).then(
    () => 'passed',
    (error: Error) => error.message,
  );
  return { outcome, warnings };
}

describe('기동할 때 Redis의 인증 확인 (T263)', () => {
  it.each([
    'WRONGPASS invalid username-password pair or user is disabled.',
    'NOAUTH HELLO must be called with the client already authenticated',
  ])('Redis가 "%s"로 거절하면 그 이유로 실패한다', async (reply) => {
    expect(await check(redisAnswering(`-${reply}\r\n`).url)).toEqual({
      outcome: `Redis가 REDIS_URL의 계정이나 비밀번호를 거절했다: ${reply}`,
      warnings: [],
    });
  });

  it.each([
    'ERR max number of clients reached',
    'LOADING Redis is loading the dataset in memory',
    'MASTERDOWN Link with MASTER is down',
    "NOPERM this user has no permissions to run the 'ping' command",
  ])('Redis가 "%s"로 답하면 확인하지 못했다고 남기고 지나간다', async (reply) => {
    expect(await check(redisAnswering(`-${reply}\r\n`).url)).toEqual({
      outcome: 'passed',
      warnings: [['redis_credentials_unverified', reply]],
    });
  });

  it('첫 연결이 끊겨도 다시 붙어 거절을 알아낸다', async () => {
    const { outcome } = await check(redisAnswering('-WRONGPASS invalid\r\n', { dropsFirst: 1 }).url);
    expect(outcome).toContain('WRONGPASS invalid');
  });

  it('Redis에 붙지 못하면 제한 시간까지만 기다리고 지나간다', async () => {
    expect(await check('redis://:token@127.0.0.1:1', 200)).toEqual({
      outcome: 'passed',
      warnings: [['redis_credentials_unverified', 'redis ping timeout (200ms)']],
    });
  });

  it('Redis가 답하지 않으면 제한 시간까지만 기다리고, 연결을 닫고 지나간다', async () => {
    const redis = redisAnswering('');
    expect(await check(redis.url, 200)).toEqual({
      outcome: 'passed',
      warnings: [['redis_credentials_unverified', 'redis ping timeout (200ms)']],
    });
    await redis.closed;
  });

  it('REDIS_URL이 없으면 확인하지 않는다', async () => {
    expect(await check(null)).toEqual({ outcome: 'passed', warnings: [] });
  });
});

describe.skipIf(!redisTestUrl)('기동할 때 Redis의 인증 확인 — 실제 Redis (T263)', () => {
  it('받아들이는 계정이면 연결을 닫고 지나간다', async () => {
    const proxy = startFreezableProxy(redisTestUrl ?? '');
    servers.push(proxy);
    expect(await check(proxy.url)).toEqual({ outcome: 'passed', warnings: [] });
    while (proxy.openConnections() > 0) await Bun.sleep(5);
  });

  it('없는 계정이면 실패한다', async () => {
    const url = new URL(redisTestUrl ?? '');
    url.username = 'nobody';
    url.password = 'wrong';
    const { outcome } = await check(url.href);
    expect(outcome).toStartWith('Redis가 REDIS_URL의 계정이나 비밀번호를 거절했다: WRONGPASS ');
  });
});
