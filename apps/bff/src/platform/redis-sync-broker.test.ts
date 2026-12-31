import { afterEach, describe, expect, it, jest, spyOn } from 'bun:test';
import { RedisClient } from 'bun';
import { elapse, settle } from '#bff/platform/fake-time';
import { FakeSubscriber } from '#bff/platform/redis/fake-subscriber';
import { numsubOf, redisTestUrl, testRedis, waitFor } from '#bff/platform/redis/testing';
import { createSyncBroker, RedisSyncBroker, type RedisSyncBrokerDeps } from '#bff/platform/redis-sync-broker';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { exitCodeWithin } from '#bff/platform/testing';

const silent = { info: () => {}, warn: () => {} };
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function recordingLogger() {
  const logs: string[] = [];
  return {
    logs,
    logger: {
      info: (event: string) => logs.push(`info:${event}`),
      warn: (event: string) => logs.push(`warn:${event}`),
    },
  };
}

/** 경고 필드까지 확인하는 테스트용 — 이름과 필드를 함께 담는다 */
function fieldRecordingLogger() {
  const warnings: { event: string; fields: Record<string, unknown> | undefined }[] = [];
  return {
    warnings,
    logger: {
      info: () => {},
      warn: (event: string, fields?: Record<string, unknown>) => warnings.push({ event, fields }),
    },
  };
}

async function resubscribed(broker: RedisSyncBroker): Promise<void> {
  for (let tick = 0; tick < 100 && !broker.isSubscribed; tick += 1) await Promise.resolve();
  expect(broker.isSubscribed).toBe(true);
}

function fakeBroker({
  subscriber = new FakeSubscriber(),
  interval = 10_000,
  logger = silent as Pick<RedisSyncBrokerDeps, 'logger'>['logger'],
  publishFails = false,
} = {}) {
  const published: { channel: string; message: string }[] = [];
  const broker = new RedisSyncBroker({
    publisher: {
      publish: async (channel: string, message: string) => {
        published.push({ channel, message });
        if (publishFails) throw new Error('publish down');
        return 1;
      },
    },
    subscriber,
    logger,
    instanceId: 'instance-a',
    resubscribeCheckIntervalMs: interval,
  });
  cleanups.push(() => broker.close());
  return { broker, subscriber, published };
}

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

  it('change·revoked·seat-taken 모두 로컬에 먼저 전달한 뒤 Redis로 발행한다 (T400)', async () => {
    const order: string[] = [];
    const broker = new RedisSyncBroker({
      publisher: {
        publish: async (_channel: string, message: string) => {
          order.push(message);
          return 1;
        },
      },
      subscriber: new FakeSubscriber(),
      logger: silent,
      instanceId: 'instance-a',
    });
    cleanups.push(() => broker.close());
    broker.subscribe('u1', () => order.push('change'));
    broker.onSessionsRevoked((userId) => order.push(`revoked ${userId}`));
    broker.onSeatTaken(({ userId, leaseId }) => order.push(`seat-taken ${userId} ${leaseId}`));

    broker.notify('u1');
    broker.publishSessionsRevoked('u1');
    broker.publishSeatTaken({ userId: 'u1', leaseId: 'l1' });

    expect(order).toEqual([
      'change',
      '{"v":1,"origin":"instance-a","type":"change","userId":"u1"}',
      'revoked u1',
      '{"v":1,"origin":"instance-a","type":"revoked","userId":"u1"}',
      'seat-taken u1 l1',
      '{"v":1,"origin":"instance-a","type":"seat-taken","userId":"u1","leaseId":"l1"}',
    ]);
  });

  it('자기 인스턴스가 보낸 메시지는 다시 전달하지 않고, 다른 인스턴스 메시지만 해제할 때까지 전달한다', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    let signals = 0;
    const revoked: string[] = [];
    broker.subscribe('u1', () => {
      signals += 1;
    });
    const stopRevoked = broker.onSessionsRevoked((userId) => revoked.push(userId));
    const taken: string[] = [];
    const stopTaken = broker.onSeatTaken(({ userId, leaseId }) => taken.push(`${userId}:${leaseId}`));
    const seatTaken = { v: 1, type: 'seat-taken', userId: 'u1', leaseId: 'l1' };
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'instance-a' }), 'sync');
    expect(signals).toBe(0);
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'instance-b' }), 'sync');
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u2', origin: 'instance-b' }), 'sync');
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'revoked', userId: 'u9', origin: 'instance-b' }), 'sync');
    subscriber.listener?.(JSON.stringify({ ...seatTaken, origin: 'instance-a' }), 'sync');
    subscriber.listener?.(JSON.stringify({ ...seatTaken, origin: 'instance-b' }), 'sync');
    subscriber.listener?.('garbage', 'sync');
    expect(signals).toBe(1);
    expect(revoked).toEqual(['u9']);
    expect(taken).toEqual(['u1:l1']);
    stopRevoked();
    stopTaken();
    subscriber.listener?.(JSON.stringify({ ...seatTaken, origin: 'instance-b' }), 'sync');
    expect(taken).toEqual(['u1:l1']);
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'revoked', userId: 'u9', origin: 'instance-b' }), 'sync');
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

  it('닫으면 구독 연결이 닫힐 때까지 기다리고, 기다리던 신호를 보내지 않는다', async () => {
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
    expect(subscriber.connected).toBe(false);
    jest.advanceTimersByTime(60_000);
    expect(signals).toBe(0);
  });

  it('기동 때 구독이 실패해도 던지지 않고, 점검 주기에 구독이 걸리면 그 사이 붙은 구독자에게 신호를 1회 보낸다 (T272)', async () => {
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    subscriber.failNext = 1;
    const { logs, logger } = recordingLogger();
    const { broker } = fakeBroker({ subscriber, logger });
    await broker.start();
    expect(broker.isSubscribed).toBe(false);
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    spyOn(Math, 'random').mockReturnValue(0.5);

    await elapse(9_999);
    expect(broker.isSubscribed).toBe(false);
    expect(logs).toEqual(['warn:sync_broker_subscribe_failed']);
    await elapse(1);
    expect(broker.isSubscribed).toBe(true);
    expect(logs).toEqual(['warn:sync_broker_subscribe_failed', 'info:sync_broker_resubscribed']);
    await elapse(2_499);
    expect(signals).toBe(0);
    await elapse(1);
    expect(signals).toBe(1);
    await elapse(60_000);
    expect(signals).toBe(1);
  });

  it('첫 SUBSCRIBE의 답이 늦어 구독이 아직 풀린 상태여도 그 사이 온 메시지는 전달한다 (T272)', async () => {
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    subscriber.subscribeResponds = false;
    const { broker } = fakeBroker({ subscriber });
    const revoked: string[] = [];
    broker.onSessionsRevoked((userId) => revoked.push(userId));
    const starting = broker.start();
    await elapse(5_000);
    await starting;

    subscriber.allowSubscribe();
    await settle();
    expect(broker.isSubscribed).toBe(false);
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'revoked', userId: 'u1', origin: 'instance-b' }), 'sync');
    expect(revoked).toEqual(['u1']);
  });

  it('첫 구독이 걸리기 전에 붙은 구독자도 구독이 걸리면 신호를 1회 받는다 (T272)', async () => {
    jest.useFakeTimers();
    const { logs, logger } = recordingLogger();
    const { broker } = fakeBroker({ logger });
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    spyOn(Math, 'random').mockReturnValue(0.5);
    await broker.start();
    expect(broker.isSubscribed).toBe(true);
    await elapse(2_499);
    expect(signals).toBe(0);
    await elapse(60_000);
    expect(signals).toBe(1);
    expect(logs).toEqual([]);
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

  it('한 리스너가 던져도 다른 리스너는 불리고 발행도 하며, 던진 까닭을 경고로 남긴다', async () => {
    const { warnings, logger } = fieldRecordingLogger();
    const { broker, published } = fakeBroker({ logger });
    const seen: string[] = [];
    broker.onSessionsRevoked(() => {
      throw new Error('boom');
    });
    broker.onSessionsRevoked((userId) => seen.push(userId));
    broker.publishSessionsRevoked('u1');
    expect(seen).toEqual(['u1']);
    expect(published).toHaveLength(1);
    expect(warnings).toEqual([{ event: 'sync_broker_listener_failed', fields: { message: 'boom', suppressed: 0 } }]);
  });

  it('주기를 정하지 않으면 5초마다 점검해 빠진 구독을 다시 건다', async () => {
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    subscriber.failNext = 1;
    const broker = new RedisSyncBroker({ publisher: { publish: async () => 1 }, subscriber, logger: silent });
    cleanups.push(() => broker.close());
    await broker.start();
    await elapse(4_999);
    expect(broker.isSubscribed).toBe(false);
    await elapse(1);
    expect(broker.isSubscribed).toBe(true);
  });
});

describe('RedisSyncBroker와 구독 연결 (T183·T189, 테스트 더블)', () => {
  // 점검 시각(3·6·9초…)과 PING 상한이 끝나는 시각(3+5=8초)이 겹치지 않게 고른 주기
  const INTERVAL = 3_000;
  const RESPONSE_TIMEOUT = 5_000;

  it('PING이 상한 안에 오지 않으면 연결을 닫고 다시 붙어 구독을 다시 걸고, 로컬 구독자에게 1회 신호를 보낸다', async () => {
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    subscriber.pingResponds = false;
    const logs: { level: string; event: string; fields: Record<string, unknown> | undefined }[] = [];
    const logger = {
      info: (event: string, fields?: Record<string, unknown>) => logs.push({ level: 'info', event, fields }),
      warn: (event: string, fields?: Record<string, unknown>) => logs.push({ level: 'warn', event, fields }),
    };
    const { broker } = fakeBroker({ subscriber, interval: INTERVAL, logger });
    await broker.start();
    subscriber.events.length = 0;
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    spyOn(Math, 'random').mockReturnValue(0.5);

    await elapse(INTERVAL);
    expect(subscriber.events).toEqual(['ping']);
    await elapse(RESPONSE_TIMEOUT - 1);
    expect(subscriber.events).toEqual(['ping']);
    expect(broker.isSubscribed).toBe(true);

    subscriber.pingResponds = true;
    await elapse(1);
    expect(broker.isSubscribed).toBe(true);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'subscribe']);
    expect(logs).toEqual([
      {
        level: 'warn',
        event: 'redis_connection_unresponsive',
        fields: { connection: 'sync-subscribe', message: 'redis ping timeout (5000ms)' },
      },
      { level: 'info', event: 'sync_broker_resubscribed', fields: { channel: 'sync' } },
    ]);
    expect(signals).toBe(0);
    await elapse(2_500);
    expect(signals).toBe(1);

    // 9초 점검의 PING에 답하면 회복을 한 줄 남긴다
    await elapse(500);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'subscribe', 'ping']);
    expect(logs.map(({ level, event }) => `${level}:${event}`)).toEqual([
      'warn:redis_connection_unresponsive',
      'info:sync_broker_resubscribed',
      'info:redis_connection_recovered',
    ]);
    expect(logs[2]?.fields).toEqual({ connection: 'sync-subscribe' });
    await elapse(60_000);
    expect(signals).toBe(1);
  });
});

describe('RedisSyncBroker 경고 제한 (T186, 테스트 더블)', () => {
  it('구독 실패와 발행 실패가 같은 순간 둘 다 나면 각자 까닭을 담아 한 줄씩 남는다', async () => {
    const subscriber = new FakeSubscriber();
    subscriber.failNext = 1;
    const { warnings, logger } = fieldRecordingLogger();
    const { broker } = fakeBroker({ subscriber, logger, publishFails: true });
    await broker.start();
    broker.notify('u1');
    await settle();
    expect(warnings).toEqual([
      { event: 'sync_broker_subscribe_failed', fields: { message: 'connection refused', suppressed: 0 } },
      { event: 'sync_broker_publish_failed', fields: { message: 'publish down', suppressed: 0 } },
    ]);
  });

  it('발행 실패 뒤 구독 연결 점검이 실패해도 그 경고가 따로 남는다', async () => {
    const INTERVAL = 3_000;
    const RESPONSE_TIMEOUT = 5_000;
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    const { logs, logger } = recordingLogger();
    const { broker } = fakeBroker({ subscriber, interval: INTERVAL, logger, publishFails: true });
    await broker.start();
    broker.notify('u1');
    await settle();
    expect(logs).toEqual(['warn:sync_broker_publish_failed']);

    subscriber.pingResponds = false;
    await elapse(INTERVAL + RESPONSE_TIMEOUT - 1);
    subscriber.pingResponds = true;
    await elapse(1);
    expect(broker.isSubscribed).toBe(true);
    expect(logs).toEqual([
      'warn:sync_broker_publish_failed',
      'warn:redis_connection_unresponsive',
      'info:sync_broker_resubscribed',
    ]);
  });

  it('같은 이름이 같은 순간 거듭 실패하면 한 줄만 남기고 원인 메시지를 싣는다', async () => {
    const { warnings, logger } = fieldRecordingLogger();
    const { broker } = fakeBroker({ logger, publishFails: true });
    await broker.start();
    broker.notify('u1');
    broker.notify('u1');
    broker.publishSessionsRevoked('u1');
    await settle();
    expect(warnings).toEqual([{ event: 'sync_broker_publish_failed', fields: { message: 'publish down', suppressed: 0 } }]);
  });
});

describe('createSyncBroker', () => {
  it('REDIS_URL이 없으면 인메모리 브로커이고, 던진 리스너를 받은 로거에 남긴다', async () => {
    const { logs, logger } = recordingLogger();
    const { broker, backend } = await createSyncBroker({ redisUrl: null }, { logger });
    expect(backend).toBe('memory');
    expect(broker).toBeInstanceOf(InMemorySyncBroker);
    broker.subscribe('u1', () => {
      throw new Error('boom');
    });
    broker.notify('u1');
    expect(logs).toEqual(['warn:sync_broker_listener_failed']);
  });

  it.skipIf(!redisTestUrl)('REDIS_URL이 있으면 Redis 브로커를 만들고 구독까지 마친다', async () => {
    const { broker, backend } = await createSyncBroker({ redisUrl: redisTestUrl }, { logger: silent });
    expect(backend).toBe('redis');
    expect(broker).toBeInstanceOf(RedisSyncBroker);
    const redisBroker = broker as RedisSyncBroker;
    cleanups.push(() => redisBroker.close());
    expect(redisBroker.isSubscribed).toBe(true);
  });
});

describe('createSyncBroker close (T179)', () => {
  it('Redis가 닿지 않아도 발행한 뒤 close하면 프로세스가 스스로 끝난다 — 발행·구독 연결을 모두 닫는다', async () => {
    // 구독 시도가 구독 연결 응답 상한(5초) 뒤 포기한 다음 close가 돈다.
    const code = await exitCodeWithin(
      `
        import { createSyncBroker } from '#bff/platform/redis-sync-broker';
        const silent = { warn() {}, info() {} };
        const { broker, close } = await createSyncBroker({ redisUrl: 'redis://127.0.0.1:1' }, { logger: silent });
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

  it('두 인스턴스가 change·revoked·seat-taken을 주고받고, 발행한 쪽 로컬은 정확히 1회만 받는다', async () => {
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
    const taken: string[] = [];
    a.onSeatTaken(({ leaseId }) => taken.push(`a:${leaseId}`));
    b.onSeatTaken(({ leaseId }) => taken.push(`b:${leaseId}`));

    a.notify('u1');
    expect(await waitFor(() => bSignals === 1)).toBe(true);
    a.publishSessionsRevoked('u1');
    expect(await waitFor(() => bRevoked.length === 1)).toBe(true);
    a.publishSeatTaken({ userId: 'u1', leaseId: 'l1' });
    expect(await waitFor(() => taken.length === 2)).toBe(true);
    await Bun.sleep(50);
    expect(taken).toEqual(['a:l1', 'b:l1']);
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
    expect(await numsubOf(admin, channel)).toBe(2);
    a.notify('u1');
    expect(await waitFor(() => bSignals === 2)).toBe(true);
  });
});
