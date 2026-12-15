import { describe, expect, it } from 'bun:test';
import { createRedisConnections, RedisCommandTimeoutError, withCommandTimeout } from '#bff/platform/redis/client';
import { redisTestUrl } from '#bff/platform/redis/testing';
import { exitCodeWithin, rejectionOf } from '#bff/platform/testing';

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
});

describe('createRedisConnections (T179)', () => {
  it('REDIS_URL이 없으면 연결을 열지 않는다', () => {
    const connections = createRedisConnections(null);
    expect(connections.open()).toBeNull();
    connections.closeAll();
  });

  it.skipIf(!redisTestUrl)('연 연결을 모두 닫는다', async () => {
    const connections = createRedisConnections(redisTestUrl);
    const clients = [connections.open(), connections.open(), connections.open()];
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
        const connections = createRedisConnections('redis://127.0.0.1:1');
        const clients = [connections.open(), connections.open(), connections.open()];
        await Promise.allSettled(clients.map((client) => client.send('PING', [])));
        connections.closeAll();
      `,
      5_000,
    );
    expect(code).toBe(0);
  }, 10_000);
});
