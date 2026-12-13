import { describe, expect, it } from 'bun:test';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { RedisSseSlotStore } from '#bff/platform/sse-slots';
import { rejectionOf } from '#bff/platform/testing';

describe('RedisSseSlotStore 응답 상한', () => {
  it('Redis 응답이 상한 안에 오지 않으면 잡기·연장·반납이 던진다', async () => {
    const store = new RedisSseSlotStore({ send: () => new Promise<never>(() => {}) }, { timeoutMs: 20 });
    expect(await rejectionOf(store.acquire('u1', 'a', 1))).toMatchObject({ message: 'sse slot redis timeout (20ms)' });
    expect(await rejectionOf(store.renew('u1', 'a'))).toMatchObject({ message: 'sse slot redis timeout (20ms)' });
    expect(await rejectionOf(store.release('u1', 'a'))).toMatchObject({ message: 'sse slot redis timeout (20ms)' });
  });
});

describe('RedisSseSlotStore 명령', () => {
  it('잡기·연장은 스크립트를 EVALSHA로 보내고, 반납은 ZREM 그대로다', async () => {
    const calls: Array<[string, string[]]> = [];
    const store = new RedisSseSlotStore({
      send: async (command: string, args: string[]) => {
        calls.push([command, args]);
        return 1;
      },
    });
    expect(await store.acquire('u1', 'a', 3)).toBe(true);
    await store.renew('u1', 'a');
    await store.release('u1', 'a');
    expect(calls.map(([command, args]) => [command, command === 'EVALSHA' ? args.slice(1) : args])).toEqual([
      ['EVALSHA', ['1', 'sse:u1', 'a', '3', '60000']],
      ['EVALSHA', ['1', 'sse:u1', 'a', '60000']],
      ['ZREM', ['sse:u1', 'a']],
    ]);
  });
});

describe.skipIf(!redisTestUrl)('RedisSseSlotStore (T060)', () => {
  it('두 Pod가 같은 저장소를 쓰면 합계가 상한을 넘지 않는다', async () => {
    const redis = await testRedis();
    const podA = new RedisSseSlotStore(redis);
    const podB = new RedisSseSlotStore(redis);
    expect(await podA.acquire('u1', 'a1', 3)).toBe(true);
    expect(await podB.acquire('u1', 'b1', 3)).toBe(true);
    expect(await podA.acquire('u1', 'a2', 3)).toBe(true);
    expect(await podB.acquire('u1', 'b2', 3)).toBe(false);
    // 다른 사용자는 따로 센다
    expect(await podB.acquire('u2', 'b3', 3)).toBe(true);
    // 반납하면 다시 잡을 수 있다
    await podA.release('u1', 'a1');
    expect(await podB.acquire('u1', 'b2', 3)).toBe(true);
  });

  it('반납하지 못한 임대(Pod 비정상 종료)는 만료 뒤 회수된다', async () => {
    const redis = await testRedis();
    const dying = new RedisSseSlotStore(redis, { ttlMs: 100 });
    const alive = new RedisSseSlotStore(redis, { ttlMs: 10_000 });
    expect(await dying.acquire('u1', 'dead', 1)).toBe(true);
    expect(await alive.acquire('u1', 'x', 1)).toBe(false);
    await Bun.sleep(150);
    expect(await alive.acquire('u1', 'x', 1)).toBe(true);
  });

  it('연장하면 만료되지 않는다', async () => {
    const redis = await testRedis();
    const store = new RedisSseSlotStore(redis, { ttlMs: 150 });
    expect(await store.acquire('u1', 'a', 1)).toBe(true);
    await Bun.sleep(100);
    await store.renew('u1', 'a');
    await Bun.sleep(100);
    expect(await store.acquire('u1', 'b', 1)).toBe(false);
  });
});
