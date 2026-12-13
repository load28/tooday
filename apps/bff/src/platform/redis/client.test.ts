import { describe, expect, it } from 'bun:test';
import { RedisCommandTimeoutError, withCommandTimeout } from '#bff/platform/redis/client';
import { rejectionOf } from '#bff/platform/testing';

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
