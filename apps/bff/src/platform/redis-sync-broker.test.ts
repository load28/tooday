import { afterEach, describe, expect, it, jest, spyOn } from 'bun:test';
import { RedisClient } from 'bun';
import { redisTestUrl, testRedis } from '#bff/platform/redis/testing';
import { createSyncBroker, parseSyncMessage, RedisSyncBroker, type SyncSubscriberClient } from '#bff/platform/redis-sync-broker';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { exitCodeWithin } from '#bff/platform/testing';

const silent = { info: () => {}, warn: () => {} };
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** 구독 연결 테스트 더블 — 재연결(onconnect)과 구독 실패를 흉내 낸다 */
class FakeSubscriber implements SyncSubscriberClient {
  connected = true;
  onconnect: ((this: RedisClient) => void) | null = null;
  subscribeCalls = 0;
  failNext = 0;
  listener: ((message: string, channel: string) => void) | null = null;
  async subscribe(_channel: string | string[], listener: (message: string, channel: string) => void): Promise<number> {
    this.subscribeCalls += 1;
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error('connection refused');
    }
    this.listener = listener;
    return 1;
  }
  // biome-ignore lint/suspicious/noExplicitAny: RedisClient.unsubscribe 오버로드를 그대로 받는다
  async unsubscribe(..._args: any[]): Promise<void> {
    this.listener = null;
  }
  close(): void {
    this.connected = false;
  }
  reconnect(): void {
    this.listener = null; // 서버는 새 연결에 구독을 이어 주지 않는다
    this.onconnect?.call(this as unknown as RedisClient);
  }
}

async function resubscribed(broker: RedisSyncBroker): Promise<void> {
  for (let tick = 0; tick < 100 && !broker.isSubscribed; tick += 1) await Promise.resolve();
  expect(broker.isSubscribed).toBe(true);
}

function fakeBroker({ subscriber = new FakeSubscriber(), interval = 10_000 } = {}) {
  const published: { channel: string; message: string }[] = [];
  const broker = new RedisSyncBroker({
    publisher: {
      publish: async (channel: string, message: string) => {
        published.push({ channel, message });
        return 1;
      },
    },
    subscriber,
    logger: silent,
    instanceId: 'instance-a',
    resubscribeCheckIntervalMs: interval,
  });
  cleanups.push(() => broker.close());
  return { broker, subscriber, published };
}

describe('InMemorySyncBroker 세션 폐기 (T052 A)', () => {
  it('publishSessionsRevoked는 등록된 리스너를 동기로 부르고, 해제 뒤에는 부르지 않는다', () => {
    const broker = new InMemorySyncBroker();
    const seen: string[] = [];
    const off = broker.onSessionsRevoked((userId) => seen.push(userId));
    broker.publishSessionsRevoked('u1');
    expect(seen).toEqual(['u1']);
    off();
    broker.publishSessionsRevoked('u1');
    expect(seen).toEqual(['u1']);
  });
});

describe('parseSyncMessage', () => {
  it('형식이 맞는 change·revoked만 통과한다', () => {
    expect(parseSyncMessage(JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'i1' }))).toEqual({
      v: 1,
      type: 'change',
      userId: 'u1',
      origin: 'i1',
    });
    expect(parseSyncMessage(JSON.stringify({ v: 1, type: 'revoked', userId: 'u1', origin: 'i1' }))?.type).toBe('revoked');
    for (const bad of [
      'not-json',
      'null',
      JSON.stringify({ v: 2, type: 'change', userId: 'u1', origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'flush', userId: 'u1', origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'change', userId: '', origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'change', userId: 7, origin: 'i1' }),
      JSON.stringify({ v: 1, type: 'change', userId: 'u1' }),
      JSON.stringify({ v: 1, type: 'change', userId: 'u'.repeat(600), origin: 'i1' }),
    ]) {
      expect(parseSyncMessage(bad)).toBeNull();
    }
  });
});

describe('RedisSyncBroker (테스트 더블)', () => {
  it('로컬 구독자에게는 즉시 1회 전달하고, 단일 채널 sync에 userId를 실어 발행한다', async () => {
    const { broker, published } = fakeBroker();
    await broker.start();
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    broker.notify('u1');
    expect(signals).toBe(1);
    expect(published).toHaveLength(1);
    expect(published[0]?.channel).toBe('sync');
    expect(JSON.parse(published[0]?.message ?? '')).toEqual({ v: 1, type: 'change', userId: 'u1', origin: 'instance-a' });
  });

  it('자기 인스턴스가 보낸 메시지는 다시 전달하지 않고, 다른 인스턴스 메시지만 전달한다', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    let signals = 0;
    const revoked: string[] = [];
    broker.subscribe('u1', () => {
      signals += 1;
    });
    broker.onSessionsRevoked((userId) => revoked.push(userId));
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'instance-a' }), 'sync');
    expect(signals).toBe(0);
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'instance-b' }), 'sync');
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u2', origin: 'instance-b' }), 'sync');
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'revoked', userId: 'u9', origin: 'instance-b' }), 'sync');
    subscriber.listener?.('garbage', 'sync');
    expect(signals).toBe(1);
    expect(revoked).toEqual(['u9']);
  });

  it('재연결되면 구독을 다시 걸고, 구독자마다 0~5초 안의 무작위 시점에 신호를 1회 보낸다', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    const signals = { u1: 0, u2: 0 };
    broker.subscribe('u1', () => {
      signals.u1 += 1;
    });
    broker.subscribe('u2', () => {
      signals.u2 += 1;
    });
    expect(subscriber.subscribeCalls).toBe(1);
    jest.useFakeTimers();
    spyOn(Math, 'random').mockReturnValueOnce(0.2).mockReturnValueOnce(0.8);

    subscriber.reconnect();
    await resubscribed(broker);
    expect(subscriber.subscribeCalls).toBe(2);
    expect(subscriber.listener).not.toBeNull();
    expect(signals).toEqual({ u1: 0, u2: 0 });
    jest.advanceTimersByTime(999);
    expect(signals).toEqual({ u1: 0, u2: 0 });
    jest.advanceTimersByTime(1);
    expect(signals).toEqual({ u1: 1, u2: 0 });
    jest.advanceTimersByTime(2_999);
    expect(signals).toEqual({ u1: 1, u2: 0 });
    jest.advanceTimersByTime(1);
    expect(signals).toEqual({ u1: 1, u2: 1 });
    jest.advanceTimersByTime(60_000);
    expect(signals).toEqual({ u1: 1, u2: 1 });
  });

  it('신호를 기다리는 사이 구독을 해제한 연결에는 신호를 보내지 않는다', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    const signals = { closed: 0, open: 0 };
    const unsubscribe = broker.subscribe('u1', () => {
      signals.closed += 1;
    });
    broker.subscribe('u1', () => {
      signals.open += 1;
    });
    jest.useFakeTimers();
    spyOn(Math, 'random').mockReturnValue(0.5);

    subscriber.reconnect();
    await resubscribed(broker);
    unsubscribe();
    jest.advanceTimersByTime(60_000);
    expect(signals).toEqual({ closed: 0, open: 1 });
  });

  it('신호를 기다리는 사이 다시 재연결되면 앞선 신호는 버리고 새 시점에 한 번만 보낸다', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    jest.useFakeTimers();
    spyOn(Math, 'random').mockReturnValueOnce(0.9).mockReturnValueOnce(0.1);

    subscriber.reconnect();
    await resubscribed(broker);
    jest.advanceTimersByTime(1_000);
    subscriber.reconnect();
    await resubscribed(broker);
    jest.advanceTimersByTime(500);
    expect(signals).toBe(1);
    jest.advanceTimersByTime(60_000);
    expect(signals).toBe(1);
  });

  it('닫으면 기다리던 신호를 보내지 않는다', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    jest.useFakeTimers();
    spyOn(Math, 'random').mockReturnValue(0.5);

    subscriber.reconnect();
    await resubscribed(broker);
    await broker.close();
    jest.advanceTimersByTime(60_000);
    expect(signals).toBe(0);
  });

  it('기동 때 구독이 실패해도 던지지 않고, 점검 주기에 다시 건다(첫 구독은 신호를 보내지 않음)', async () => {
    const subscriber = new FakeSubscriber();
    subscriber.failNext = 1;
    const { broker } = fakeBroker({ subscriber, interval: 10 });
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    await broker.start();
    expect(broker.isSubscribed).toBe(false);
    await Bun.sleep(40);
    expect(broker.isSubscribed).toBe(true);
    expect(signals).toBe(0);
  });

  it('발행이 실패해도 로컬 전달은 이미 끝났고 예외가 새지 않는다', async () => {
    const broker = new RedisSyncBroker({
      publisher: { publish: async () => Promise.reject(new Error('redis down')) },
      subscriber: new FakeSubscriber(),
      logger: silent,
    });
    cleanups.push(() => broker.close());
    const revoked: string[] = [];
    broker.onSessionsRevoked((userId) => revoked.push(userId));
    broker.publishSessionsRevoked('u1');
    expect(revoked).toEqual(['u1']);
    await Bun.sleep(5);
  });

  it('한 리스너가 던져도 다른 리스너는 불린다', async () => {
    const { broker } = fakeBroker();
    const seen: string[] = [];
    broker.onSessionsRevoked(() => {
      throw new Error('boom');
    });
    broker.onSessionsRevoked((userId) => seen.push(userId));
    broker.publishSessionsRevoked('u1');
    expect(seen).toEqual(['u1']);
  });
});

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await Bun.sleep(10);
  }
  return predicate();
}

describe('createSyncBroker', () => {
  it('REDIS_URL이 없으면 인메모리 브로커', async () => {
    const { broker, backend } = await createSyncBroker({ redisUrl: null, logger: silent });
    expect(backend).toBe('memory');
    expect(broker).toBeInstanceOf(InMemorySyncBroker);
  });

  it.skipIf(!redisTestUrl)('REDIS_URL이 있으면 Redis 브로커를 만들고 구독까지 마친다', async () => {
    const { broker, backend } = await createSyncBroker({ redisUrl: redisTestUrl, logger: silent });
    expect(backend).toBe('redis');
    expect(broker).toBeInstanceOf(RedisSyncBroker);
    const redisBroker = broker as RedisSyncBroker;
    cleanups.push(() => redisBroker.close());
    expect(redisBroker.isSubscribed).toBe(true);
  });
});

describe('createSyncBroker close (T179)', () => {
  it('Redis가 닿지 않아도 발행한 뒤 close하면 프로세스가 스스로 끝난다 — 발행·구독 연결을 모두 닫는다', async () => {
    // 구독 시도가 SUBSCRIBE_TIMEOUT_MS(5초) 뒤 포기한 다음 close가 돈다.
    const code = await exitCodeWithin(
      `
        import { createSyncBroker } from '#bff/platform/redis-sync-broker';
        const silent = { warn() {}, info() {} };
        const { broker, close } = await createSyncBroker({ redisUrl: 'redis://127.0.0.1:1', logger: silent });
        broker.notify('u1');
        await close();
      `,
      12_000,
    );
    expect(code).toBe(0);
  }, 15_000);
});

describe.skipIf(!redisTestUrl)('RedisSyncBroker (Redis)', () => {
  function realBroker(channel: string) {
    const broker = new RedisSyncBroker({
      publisher: new RedisClient(redisTestUrl ?? ''),
      subscriber: new RedisClient(redisTestUrl ?? ''),
      logger: silent,
      channel,
      resubscribeCheckIntervalMs: 100,
      resubscribeSignalSpreadMs: 100,
    });
    cleanups.push(() => broker.close());
    return broker;
  }

  it('두 인스턴스가 change·revoked를 주고받고, 발행한 쪽 로컬은 정확히 1회만 받는다', async () => {
    const channel = `sync-test-${crypto.randomUUID()}`;
    const a = realBroker(channel);
    const b = realBroker(channel);
    await a.start();
    await b.start();
    let aSignals = 0;
    let bSignals = 0;
    const bRevoked: string[] = [];
    a.subscribe('u1', () => {
      aSignals += 1;
    });
    b.subscribe('u1', () => {
      bSignals += 1;
    });
    b.onSessionsRevoked((userId) => bRevoked.push(userId));

    a.notify('u1');
    expect(await waitFor(() => bSignals === 1)).toBe(true);
    a.publishSessionsRevoked('u1');
    expect(await waitFor(() => bRevoked.length === 1)).toBe(true);
    await Bun.sleep(50);
    expect(aSignals).toBe(1);
    expect(bSignals).toBe(1);
    expect(bRevoked).toEqual(['u1']);
  });

  it('구독 연결이 끊겼다 다시 붙으면 구독을 복구하고 로컬 구독자에게 1회 신호를 보낸다', async () => {
    const channel = `sync-test-${crypto.randomUUID()}`;
    const a = realBroker(channel);
    const b = realBroker(channel);
    await a.start();
    await b.start();
    let bSignals = 0;
    b.subscribe('u1', () => {
      bSignals += 1;
    });

    // 서버 쪽에서 구독 연결을 모두 끊는다(네트워크 단절·Redis 재시작 흉내)
    const admin = await testRedis();
    await admin.send('CLIENT', ['KILL', 'TYPE', 'pubsub']);
    expect(await waitFor(() => bSignals >= 1 && a.isSubscribed && b.isSubscribed)).toBe(true);
    expect(bSignals).toBe(1); // 재연결 뒤 따라잡기 신호 1회

    // 복구 뒤에는 다른 인스턴스 신호가 다시 전달된다
    const numsub = (await admin.send('PUBSUB', ['NUMSUB', channel])) as [string, number];
    expect(Number(numsub[1])).toBe(2);
    a.notify('u1');
    expect(await waitFor(() => bSignals === 2)).toBe(true);
  });
});
