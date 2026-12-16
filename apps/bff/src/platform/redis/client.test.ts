import { describe, expect, it } from 'bun:test';
import {
  createRedisClient,
  createRedisConnections,
  RedisCommandTimeoutError,
  withCommandTimeout,
} from '#bff/platform/redis/client';
import { redisTestUrl, startFreezableProxy, testRedis } from '#bff/platform/redis/testing';
import { exitCodeWithin, rejectionOf, silentLogger } from '#bff/platform/testing';

describe('withCommandTimeout (T065)', () => {
  const fake = {
    fast: async () => 'ok',
    hang: () => new Promise<string>(() => {}),
    sync: () => 42,
    connected: true,
  };

  it('제때 오는 응답은 그대로 돌려준다', async () => {
    expect(await withCommandTimeout(fake, 50).fast()).toBe('ok');
  });

  it('응답이 없으면 상한 뒤 던진다', async () => {
    expect(await rejectionOf(withCommandTimeout(fake, 20).hang())).toBeInstanceOf(RedisCommandTimeoutError);
  });

  it('동기 메서드와 속성은 건드리지 않는다', () => {
    const client = withCommandTimeout(fake, 20);
    expect(client.sync()).toBe(42);
    expect(client.connected).toBe(true);
  });

  it('연결 수명 메서드는 원래 객체에서 호출한다', () => {
    class Client {
      #open = true;
      get open(): boolean {
        return this.#open;
      }
      close(): void {
        this.#open = false;
      }
    }
    const client = new Client();
    withCommandTimeout(client, 20).close();
    expect(client.open).toBe(false);
  });

  it('close는 onClose를 먼저 한 번 부른 뒤 원래 연결을 닫는다 (T184)', () => {
    const calls: string[] = [];
    const client = { close: () => calls.push('close') };
    withCommandTimeout(client, 20, { onClose: () => calls.push('onClose') }).close();
    expect(calls).toEqual(['onClose', 'close']);
  });
});

describe('createRedisConnections (T179)', () => {
  it('REDIS_URL이 없으면 연결을 열지 않는다', () => {
    const connections = createRedisConnections(null, { logger: silentLogger });
    expect(connections.open('a')).toBeNull();
    connections.closeAll();
  });

  it.skipIf(!redisTestUrl)('연 연결을 모두 닫는다', async () => {
    const connections = createRedisConnections(redisTestUrl, { logger: silentLogger });
    const clients = [connections.open('a'), connections.open('b'), connections.open('c')];
    try {
      for (const client of clients) expect(await client?.send('PING', [])).toBe('PONG');
      expect(clients.map((client) => client?.connected)).toEqual([true, true, true]);
      connections.closeAll();
      expect(clients.map((client) => client?.connected)).toEqual([false, false, false]);
    } finally {
      for (const client of clients) client?.close();
    }
  });

  it('Redis가 닿지 않아도 closeAll 뒤에는 프로세스가 스스로 끝난다', async () => {
    const code = await exitCodeWithin(
      `
        import { createRedisConnections } from '#bff/platform/redis/client';
        const logger = { info() {}, warn() {} };
        const connections = createRedisConnections('redis://127.0.0.1:1', { logger });
        const clients = [connections.open('a'), connections.open('b'), connections.open('c')];
        await Promise.allSettled(clients.map((client) => client.send('PING', [])));
        connections.closeAll();
      `,
      5_000,
    );
    expect(code).toBe(0);
  }, 10_000);
});

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !predicate()) await Bun.sleep(20);
  return predicate();
}

function recordingLogger() {
  const logs: string[] = [];
  return {
    logs,
    logger: {
      info: (event: string, fields?: Record<string, unknown>) => logs.push(`info:${event}:${fields?.connection}`),
      warn: (event: string, fields?: Record<string, unknown>) => logs.push(`warn:${event}:${fields?.connection}`),
    },
  };
}

describe.skipIf(!redisTestUrl)('createRedisClient 점검 (T184, Redis)', () => {
  it('닫은 연결은 점검이 다시 붙이지 않는다', async () => {
    const client = createRedisClient(redisTestUrl ?? '', { name: 'test', logger: silentLogger });
    expect(await client.send('PING', [])).toBe('PONG');
    client.close();
    await Bun.sleep(6_000);
    expect(client.connected).toBe(false);
  }, 15_000);

  it('명령 연결이 응답하지 않으면(반쯤 열린 연결) PING으로 알아차리고 새로 붙어 명령이 다시 성공한다', async () => {
    const proxy = startFreezableProxy(redisTestUrl ?? '');
    const { logs, logger } = recordingLogger();
    const client = createRedisClient(proxy.url, { name: 'refresh-tokens', logger });
    try {
      await client.set('t184:key', 'v');
      const dropped = proxy.freezeExisting();

      const results: string[] = [];
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline && results.at(-1) !== 'v') {
        const started = Date.now();
        try {
          results.push((await client.get('t184:key')) ?? 'null');
        } catch (error) {
          results.push(error instanceof RedisCommandTimeoutError ? 'timeout' : 'error');
        }
        await Bun.sleep(Math.max(0, 1_000 - (Date.now() - started)));
      }

      expect(results.at(-1)).toBe('v');
      expect(results[0]).toBe('timeout');
      // 다시 응답한다는 기록은 새 연결에 보낸 다음 점검 PING이 남긴다
      expect(await waitFor(() => logs.length === 2, 6_000)).toBe(true);
      expect(logs).toEqual([
        'warn:redis_connection_unresponsive:refresh-tokens',
        'info:redis_connection_recovered:refresh-tokens',
      ]);
      expect(dropped()).toBeGreaterThan(0);
      expect(proxy.openConnections()).toBe(1);
    } finally {
      client.close();
      proxy.stop();
      await (await testRedis()).del('t184:key');
    }
  }, 30_000);

  it('응답이 1초 넘게 늦어도 점검 상한(5초) 안에 오면 끊김으로 보지 않는다', async () => {
    const proxy = startFreezableProxy(redisTestUrl ?? '');
    const { logs, logger } = recordingLogger();
    const createdAt = Date.now();
    const client = createRedisClient(proxy.url, { name: 'test', logger });
    try {
      expect(await client.send('PING', [])).toBe('PONG');
      // 첫 점검 PING(생성 5초 뒤)이 4~7초 붙잡힌 요청과 함께 약 2초 기다린다(바쁜 서버)
      await Bun.sleep(createdAt + 4_000 - Date.now());
      const release = proxy.holdExisting();
      await Bun.sleep(createdAt + 7_000 - Date.now());
      // 붙잡은 바이트가 없으면 점검 PING이 늦어지지 않은 것이라 이 테스트는 아무것도 확인하지 못한다
      expect(release()).toBeGreaterThan(0);
      await Bun.sleep(createdAt + 12_000 - Date.now());
      expect(logs).toEqual([]);
      expect(proxy.openConnections()).toBe(1);
    } finally {
      client.close();
      proxy.stop();
    }
  }, 20_000);

  it('연결을 닫지 않아도 점검 타이머는 프로세스를 붙잡지 않는다', async () => {
    const code = await exitCodeWithin(
      `
        import { createRedisClient } from '#bff/platform/redis/client';
        const logger = { info() {}, warn() {} };
        const client = createRedisClient(${JSON.stringify(redisTestUrl)}, { name: 'a', logger });
        await client.send('PING', []);
      `,
      5_000,
    );
    expect(code).toBe(0);
  }, 10_000);

  it('연결이 응답하면 점검이 연결을 바꾸지 않는다', async () => {
    const proxy = startFreezableProxy(redisTestUrl ?? '');
    const { logs, logger } = recordingLogger();
    const client = createRedisClient(proxy.url, { name: 'test', logger });
    try {
      expect(await client.send('PING', [])).toBe('PONG');
      await Bun.sleep(6_000);
      expect(proxy.openConnections()).toBe(1);
      expect(await client.send('PING', [])).toBe('PONG');
      expect(proxy.openConnections()).toBe(1);
      expect(logs).toEqual([]);
    } finally {
      client.close();
      proxy.stop();
    }
  }, 15_000);
});
