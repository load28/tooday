import { describe, expect, it } from 'bun:test';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { RedisSseSlotStore, type SseSlot } from '#bff/platform/sse-slots';
import { rejectionOf } from '#bff/platform/testing';

const slot = (userId: string, connectionId: string, leaseId = 'lease'): SseSlot => ({ userId, connectionId, leaseId });

describe('RedisSseSlotStore 응답 상한', () => {
  it('Redis 응답이 상한 안에 오지 않으면 잡기·연장·반납이 던진다', async () => {
    const store = new RedisSseSlotStore({ send: () => new Promise<never>(() => {}) }, { timeoutMs: 20 });
    expect(await rejectionOf(store.acquire(slot('u1', 'a'), 1))).toMatchObject({ message: 'sse slot redis timeout (20ms)' });
    expect(await rejectionOf(store.renew(slot('u1', 'a'), 1))).toMatchObject({ message: 'sse slot redis timeout (20ms)' });
    expect(await rejectionOf(store.release(slot('u1', 'a')))).toMatchObject({ message: 'sse slot redis timeout (20ms)' });
  });
});

describe('RedisSseSlotStore 명령', () => {
  it('잡기·연장은 스크립트를 EVALSHA로 보내고, 반납은 ZREM 그대로다', async () => {
    const calls: Array<[string, string[]]> = [];
    const store = new RedisSseSlotStore({
      send: async (command: string, args: string[]) => {
        calls.push([command, args]);
        return command === 'EVALSHA' && calls.length > 1 ? 1 : [1, []];
      },
    });
    expect((await store.acquire(slot('u1', 'a'), 3)).held).toBe(true);
    expect(await store.renew(slot('u1', 'a'), 3)).toBe(true);
    await store.release(slot('u1', 'a'));
    expect(calls.map(([command, args]) => [command, command === 'EVALSHA' ? args.slice(1) : args])).toEqual([
      ['EVALSHA', ['1', 'sse:u1', 'a:lease', 'a:', '3', '60000']],
      ['EVALSHA', ['1', 'sse:u1', 'a:lease', 'a:', '3', '60000']],
      ['ZREM', ['sse:u1', 'a:lease']],
    ]);
  });
});

describe.skipIf(!redisTestUrl)('RedisSseSlotStore (T060)', () => {
  it('두 Pod가 같은 저장소를 쓰면 합계가 상한을 넘지 않는다', async () => {
    const redis = await testRedis();
    const podA = new RedisSseSlotStore(redis);
    const podB = new RedisSseSlotStore(redis);
    expect((await podA.acquire(slot('u1', 'a1'), 3)).held).toBe(true);
    expect((await podB.acquire(slot('u1', 'b1'), 3)).held).toBe(true);
    expect((await podA.acquire(slot('u1', 'a2'), 3)).held).toBe(true);
    expect((await podB.acquire(slot('u1', 'b2'), 3)).held).toBe(false);
    // 다른 사용자는 따로 센다
    expect((await podB.acquire(slot('u2', 'b3'), 3)).held).toBe(true);
    // 반납하면 다시 잡을 수 있다
    await podA.release(slot('u1', 'a1'));
    expect((await podB.acquire(slot('u1', 'b2'), 3)).held).toBe(true);
  });

  it('반납하지 못한 임대(Pod 비정상 종료)는 만료 뒤 회수된다', async () => {
    const redis = await testRedis();
    const dying = new RedisSseSlotStore(redis, { ttlMs: 100 });
    const alive = new RedisSseSlotStore(redis, { ttlMs: 10_000 });
    expect((await dying.acquire(slot('u1', 'dead'), 1)).held).toBe(true);
    expect((await alive.acquire(slot('u1', 'x'), 1)).held).toBe(false);
    await Bun.sleep(150);
    expect((await alive.acquire(slot('u1', 'x'), 1)).held).toBe(true);
  });

  it('다른 연결이 키를 살려 두어도 만료된 임대는 세지 않는다 (T388)', async () => {
    const redis = await testRedis();
    const dying = new RedisSseSlotStore(redis, { ttlMs: 100 });
    const alive = new RedisSseSlotStore(redis, { ttlMs: 10_000 });
    expect((await dying.acquire(slot('u1', 'dead'), 2)).held).toBe(true);
    expect((await alive.acquire(slot('u1', 'x'), 2)).held).toBe(true);
    expect(await alive.renew(slot('u1', 'y'), 2)).toBe(false);
    await Bun.sleep(150);
    expect(await alive.renew(slot('u1', 'y'), 2)).toBe(true);
    expect((await alive.acquire(slot('u1', 'z'), 2)).held).toBe(false);
  });

  it('연장하면 만료되지 않는다', async () => {
    const redis = await testRedis();
    const store = new RedisSseSlotStore(redis, { ttlMs: 150 });
    expect((await store.acquire(slot('u1', 'a'), 1)).held).toBe(true);
    await Bun.sleep(100);
    expect(await store.renew(slot('u1', 'a'), 1)).toBe(true);
    await Bun.sleep(100);
    expect((await store.acquire(slot('u1', 'b'), 1)).held).toBe(false);
  });

  it('상한이 차지 않아도 같은 연결은 자리를 하나만 쓰고, 이어받은 앞의 임대를 알려 준다 (T382)', async () => {
    const redis = await testRedis();
    const store = new RedisSseSlotStore(redis);
    expect(await store.acquire(slot('u1', 'tab', 'before'), 5)).toEqual({ held: true, takenOverLeaseIds: [] });
    expect(await store.acquire(slot('u1', 'tab', 'after'), 5)).toEqual({ held: true, takenOverLeaseIds: ['before'] });
    expect(await redis.send('ZRANGE', ['sse:u1', '0', '-1'])).toEqual(['tab:after']);
    expect(await store.acquire(slot('u1', 'tab', 'refused'), 0)).toEqual({ held: false, takenOverLeaseIds: ['after'] });
  });

  it('같은 연결이 다른 Pod에서 다시 잡으면 앞의 자리를 이어받고, 앞 Pod의 연장과 반납은 새 자리를 건드리지 않는다 (T382)', async () => {
    const redis = await testRedis();
    const podA = new RedisSseSlotStore(redis);
    const podB = new RedisSseSlotStore(redis);
    const before = slot('u1', 'tab', 'before');
    const after = slot('u1', 'tab', 'after');
    expect((await podA.acquire(before, 2)).held).toBe(true);
    expect((await podA.acquire(slot('u1', 'tab-2'), 2)).held).toBe(true);
    expect((await podA.acquire(slot('u2', 'tab'), 1)).held).toBe(true);
    expect((await podB.acquire(after, 2)).held).toBe(true);
    expect(await podA.renew(before, 3)).toBe(false);
    expect((await redis.send('ZRANGE', ['sse:u1', '0', '-1'])).toSorted()).toEqual(['tab-2:lease', 'tab:after']);
    await podA.release(before);
    expect((await podB.acquire(slot('u1', 'tab-3'), 2)).held).toBe(false);
    expect((await podB.acquire(slot('u2', 'tab-2'), 1)).held).toBe(false);
    await podB.release(after);
    expect((await podB.acquire(slot('u1', 'tab-3'), 2)).held).toBe(true);
  });

  it('저장소가 자리를 잃었으면 연장이 다시 올린다. 상한이 찼으면 올리지 않고, 아직 앉아 있는 자리는 상한이 차도 이어 간다 (T388)', async () => {
    const redis = await testRedis();
    const store = new RedisSseSlotStore(redis, { ttlMs: 150 });
    expect((await store.acquire(slot('u1', 'a'), 2)).held).toBe(true);
    await redis.send('FLUSHDB', []);
    expect(await store.renew(slot('u1', 'a'), 2)).toBe(true);
    expect(await redis.send('PTTL', ['sse:u1'])).toBeWithin(1, 151);
    expect((await store.acquire(slot('u1', 'b'), 2)).held).toBe(true);
    expect(await store.renew(slot('u1', 'c'), 2)).toBe(false);
    expect(await store.renew(slot('u1', 'a'), 1)).toBe(true);
    expect((await redis.send('ZRANGE', ['sse:u1', '0', '-1'])).toSorted()).toEqual(['a:lease', 'b:lease']);
    await Bun.sleep(200);
    expect(await store.renew(slot('u1', 'c'), 1)).toBe(true);
    expect(await redis.send('ZRANGE', ['sse:u1', '0', '-1'])).toEqual(['c:lease']);
  });

  it('같은 자리를 다시 잡아도 하나이고, 자기 임대를 빼앗은 것으로 알리지 않는다 (T388)', async () => {
    const redis = await testRedis();
    const store = new RedisSseSlotStore(redis);
    expect(await store.acquire(slot('u1', 'a'), 1)).toEqual({ held: true, takenOverLeaseIds: [] });
    expect(await store.acquire(slot('u1', 'a'), 1)).toEqual({ held: true, takenOverLeaseIds: [] });
    expect(await redis.send('ZRANGE', ['sse:u1', '0', '-1'])).toEqual(['a:lease']);
  });
});
