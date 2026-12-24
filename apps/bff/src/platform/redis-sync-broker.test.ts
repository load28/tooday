import { afterEach, describe, expect, it, jest, spyOn } from 'bun:test';
import { RedisClient } from 'bun';
import type { SubscriberClient } from '#bff/platform/redis/subscription';
import { redisTestUrl, startFreezableProxy, testRedis } from '#bff/platform/redis/testing';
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

/**
 * 구독 연결 테스트 더블 — 재연결(onconnect)과 구독 실패, 응답하지 않는 연결(PING·연결 무응답)을 흉내 낸다.
 * Bun RedisClient처럼 닫힌 연결의 SUBSCRIBE는 거절하고, 닫으면 대기 중인 PING을 거절한다.
 * 연결도 Bun처럼 겹친 connect는 진행 중인 시도 하나를 같이 기다리고, 이미 붙어 있으면 바로 이행한다.
 */
class FakeSubscriber implements SubscriberClient {
  connected = true;
  onconnect: ((this: RedisClient) => void) | null = null;
  subscribeCalls = 0;
  failNext = 0;
  pingResponds = true;
  /** PING이 이 오류로 답한다(예: BUSY) */
  pingError: Error | null = null;
  connectResponds = true;
  unsubscribeResponds = true;
  inSubscriberMode = true;
  subscribeResponds = true;
  readonly events: string[] = [];
  listener: ((message: string, channel: string) => void) | null = null;
  private answerSubscribe = () => {};
  private answerUnsubscribe = () => {};
  private readonly pendingPings = new Set<{ resolve: (answer: 'PONG') => void; reject: (error: Error) => void }>();
  private pendingConnect: { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } | null = null;
  async subscribe(_channel: string | string[], listener: (message: string, channel: string) => void): Promise<number> {
    this.events.push('subscribe');
    this.subscribeCalls += 1;
    if (!this.connected) throw new Error('Connection closed');
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error('connection refused');
    }
    if (!this.subscribeResponds) {
      await new Promise<void>((resolve) => {
        this.answerSubscribe = resolve;
      });
    }
    this.listener = listener;
    return 1;
  }
  allowSubscribe(): void {
    this.subscribeResponds = true;
    this.answerSubscribe();
  }
  // biome-ignore lint/suspicious/noExplicitAny: RedisClient.unsubscribe 오버로드를 그대로 받는다
  unsubscribe(..._args: any[]): Promise<void> {
    this.events.push('unsubscribe');
    if (!this.inSubscriberMode) throw new Error('not in subscriber mode');
    return this.finishUnsubscribe();
  }
  private async finishUnsubscribe(): Promise<void> {
    if (!this.unsubscribeResponds) {
      await new Promise<void>((resolve) => {
        this.answerUnsubscribe = resolve;
      });
    }
    this.listener = null;
  }
  allowUnsubscribe(): void {
    this.unsubscribeResponds = true;
    this.answerUnsubscribe();
  }
  ping(): Promise<'PONG'> {
    this.events.push('ping');
    if (this.pingError) return Promise.reject(this.pingError);
    if (this.pingResponds) return Promise.resolve('PONG');
    return new Promise((resolve, reject) => this.pendingPings.add({ resolve, reject }));
  }
  allowPing(): void {
    this.pingResponds = true;
    for (const { resolve } of this.pendingPings) resolve('PONG');
    this.pendingPings.clear();
  }
  connect(): Promise<void> {
    if (this.connected) return Promise.resolve();
    if (this.pendingConnect) return this.pendingConnect.promise;
    this.events.push('connect');
    let resolve = () => {};
    let reject: (error: Error) => void = () => {};
    const promise = new Promise<void>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    this.pendingConnect = { promise, resolve, reject };
    if (this.connectResponds) queueMicrotask(() => this.finishConnect());
    return promise;
  }
  /** 멈춰 있던 연결 시도가 붙는다 — 그 시도를 기다리던 호출이 모두 이행한다 */
  allowConnect(): void {
    this.connectResponds = true;
    this.finishConnect();
  }
  private finishConnect(): void {
    const attempt = this.pendingConnect;
    if (!attempt) return;
    this.pendingConnect = null;
    this.connected = true;
    this.listener = null;
    this.onconnect?.call(this as unknown as RedisClient);
    attempt.resolve();
  }
  /** 닫으면 진행 중인 연결 시도도 거절된다(57회차 실측: 분단 중 heartbeat가 닫으면 브로커의 connect가 `Connection closed`) */
  close(): void {
    this.events.push('close');
    this.connected = false;
    for (const { reject } of this.pendingPings) reject(new Error('Connection closed'));
    this.pendingPings.clear();
    const attempt = this.pendingConnect;
    this.pendingConnect = null;
    attempt?.reject(new Error('Connection closed'));
  }
  /** 구독 모드에서 오류 응답(BUSY)을 받은 Bun처럼 연결이 닫히고, 기다리던 PING은 답 없이 남고, 자동 재연결은 없다(57회차 실측) */
  dropBySubscribeModeError(): void {
    this.connected = false;
    this.listener = null;
  }
  reconnect(): void {
    this.listener = null; // 서버는 새 연결에 구독을 이어 주지 않는다
    this.onconnect?.call(this as unknown as RedisClient);
  }
}

/** 대기 중인 promise 연쇄를 끝까지 흘려보낸다(가짜 타이머 테스트에서 시간을 움직인 뒤) */
async function settle(): Promise<void> {
  for (let tick = 0; tick < 100; tick += 1) await Promise.resolve();
}

/**
 * 가짜 시간을 100ms씩 움직이며 그 사이 promise 연쇄를 흘려보낸다 — 실제 이벤트 루프처럼 타이머 콜백 사이에
 * 마이크로태스크가 돈다(한 번에 크게 움직이면 그 사이 끝났어야 할 PING 결과가 반영되지 않는다).
 */
async function elapse(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 100) {
    jest.advanceTimersByTime(Math.min(100, left));
    await settle();
  }
}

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

function expectReconnectedOnce(logs: string[]): void {
  const [first, ...afterReconnect] = logs;
  expect(first).toBe('warn:redis_connection_unresponsive');
  expect(afterReconnect.sort()).toEqual(['info:redis_connection_recovered', 'info:sync_broker_resubscribed']);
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

  it('자기 인스턴스가 보낸 메시지는 다시 전달하지 않고, 다른 인스턴스 메시지만 해제할 때까지 전달한다', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    let signals = 0;
    const revoked: string[] = [];
    broker.subscribe('u1', () => {
      signals += 1;
    });
    const stopRevoked = broker.onSessionsRevoked((userId) => revoked.push(userId));
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'instance-a' }), 'sync');
    expect(signals).toBe(0);
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u1', origin: 'instance-b' }), 'sync');
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'change', userId: 'u2', origin: 'instance-b' }), 'sync');
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'revoked', userId: 'u9', origin: 'instance-b' }), 'sync');
    subscriber.listener?.('garbage', 'sync');
    expect(signals).toBe(1);
    expect(revoked).toEqual(['u9']);
    stopRevoked();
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

  it('구독을 다시 거는 사이 닫으면 늦은 답이 와도 신호와 로그를 남기지 않는다 (T272)', async () => {
    const { logs, logger } = recordingLogger();
    const { broker, subscriber } = fakeBroker({ logger });
    await broker.start();
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    jest.useFakeTimers();
    subscriber.subscribeResponds = false;
    subscriber.reconnect();
    await settle();
    await broker.close();
    subscriber.allowSubscribe();
    await elapse(60_000);
    expect(broker.isSubscribed).toBe(false);
    expect(signals).toBe(0);
    expect(logs).toEqual([]);
  });

  it('첫 SUBSCRIBE가 답하지 않으면 5초 뒤 실패를 남기고 기동을 마치며, 늦은 답 뒤에는 메시지를 받고 다음 점검에 비우고 다시 건다 (T272)', async () => {
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    subscriber.subscribeResponds = false;
    const { warnings, logger } = fieldRecordingLogger();
    const { broker } = fakeBroker({ subscriber, interval: 6_000, logger });
    let started = false;
    void broker.start().then(() => {
      started = true;
    });

    await elapse(4_999);
    expect(started).toBe(false);
    expect(warnings).toEqual([]);
    await elapse(1);
    expect(started).toBe(true);
    expect(broker.isSubscribed).toBe(false);
    expect(warnings).toEqual([
      { event: 'sync_broker_subscribe_failed', fields: { message: 'redis subscribe timeout (5000ms)', suppressed: 0 } },
    ]);

    subscriber.allowSubscribe();
    await settle();
    expect(broker.isSubscribed).toBe(false);
    const revoked: string[] = [];
    broker.onSessionsRevoked((userId) => revoked.push(userId));
    subscriber.listener?.(JSON.stringify({ v: 1, type: 'revoked', userId: 'u1', origin: 'instance-b' }), 'sync');
    expect(revoked).toEqual(['u1']);
    await elapse(1_000);
    expect(broker.isSubscribed).toBe(true);
    expect(subscriber.events.filter((event) => event !== 'ping')).toEqual(['subscribe', 'unsubscribe', 'subscribe']);
  });

  it('처음부터 구독이 걸린 기동은 SUBSCRIBE 하나만 보내고 로그를 남기지 않는다 (T272)', async () => {
    const { logs, logger } = recordingLogger();
    const subscriber = new FakeSubscriber();
    subscriber.connected = false;
    const { broker } = fakeBroker({ subscriber, logger });
    await broker.start();
    await settle();
    expect(broker.isSubscribed).toBe(true);
    expect(subscriber.events).toEqual(['connect', 'subscribe']);
    expect(logs).toEqual([]);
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

  it('비울 구독이 없으면 그 자리에서 바로 다시 건다 — 한 박자 늦으면 답이 없는 동안 점검을 하나씩 거른다 (T320)', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    subscriber.inSubscriberMode = false;
    subscriber.events.length = 0;
    subscriber.reconnect();
    expect(subscriber.events).toEqual(['unsubscribe', 'subscribe']);
  });
});

describe('RedisSyncBroker 구독 연결 점검 (T183·T189, 테스트 더블)', () => {
  // 점검 시각(3·6·9초…)과 PING 상한이 끝나는 시각(3+5=8초)이 겹치지 않게 고른 주기
  const INTERVAL = 3_000;
  const RESPONSE_TIMEOUT = 5_000;

  async function startedBroker(subscriber = new FakeSubscriber(), interval = INTERVAL) {
    jest.useFakeTimers();
    const { logs, logger } = recordingLogger();
    const { broker } = fakeBroker({ subscriber, interval, logger });
    await broker.start();
    subscriber.events.length = 0;
    return { broker, subscriber, logs };
  }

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

  it('새 연결의 PING 답이 재구독보다 먼저 와도 구독은 아직 풀린 상태이고, 따라잡기 신호는 재구독 뒤에 1회 보낸다 (T271)', async () => {
    const subscriber = new FakeSubscriber();
    subscriber.pingResponds = false;
    const { broker, logs } = await startedBroker(subscriber);
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });
    spyOn(Math, 'random').mockReturnValue(0);

    await elapse(INTERVAL + RESPONSE_TIMEOUT - 1);
    subscriber.unsubscribeResponds = false;
    subscriber.subscribeResponds = false;
    await elapse(1_001);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'ping']);
    subscriber.allowUnsubscribe();
    subscriber.allowPing();
    await settle();
    expect(subscriber.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'ping', 'subscribe']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
    expect(broker.isSubscribed).toBe(false);

    await elapse(1_000);
    expect(signals).toBe(0);
    subscriber.allowSubscribe();
    await settle();
    expect(broker.isSubscribed).toBe(true);
    expect(logs).toEqual([
      'warn:redis_connection_unresponsive',
      'info:redis_connection_recovered',
      'info:sync_broker_resubscribed',
    ]);
    await elapse(60_000);
    expect(signals).toBe(1);
  });

  it('PING이 바로 오면 연결을 그대로 두고 신호도 보내지 않는다 — PING은 점검 주기마다 하나뿐이다', async () => {
    const { broker, subscriber, logs } = await startedBroker();
    let signals = 0;
    broker.subscribe('u1', () => {
      signals += 1;
    });

    await elapse(INTERVAL - 1);
    expect(subscriber.events).toEqual([]);
    await elapse(1);
    expect(subscriber.events).toEqual(['ping']);
    await elapse(INTERVAL * 2);
    expect(subscriber.events).toEqual(['ping', 'ping', 'ping']);
    expect(logs).toEqual([]);
    expect(broker.isSubscribed).toBe(true);
    await elapse(60_000);
    expect(signals).toBe(0);
  });

  it('start 전에는 구독 연결에 PING을 보내지 않는다 — 점검은 start에서 시작한다', async () => {
    jest.useFakeTimers();
    const { logs, logger } = recordingLogger();
    const { subscriber } = fakeBroker({ interval: INTERVAL, logger });

    await elapse(INTERVAL * 3);
    expect(subscriber.events).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('PING이 오류로 답하면(BUSY) 바로 닫고 다시 붙어 구독을 다시 건다', async () => {
    const { warnings, logger } = fieldRecordingLogger();
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    const { broker } = fakeBroker({ subscriber, interval: INTERVAL, logger });
    await broker.start();
    subscriber.events.length = 0;
    subscriber.pingError = new Error('BUSY Redis is busy running a script');

    await elapse(INTERVAL);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'subscribe']);
    expect(broker.isSubscribed).toBe(true);
    expect(warnings).toEqual([
      {
        event: 'redis_connection_unresponsive',
        fields: { connection: 'sync-subscribe', message: 'BUSY Redis is busy running a script' },
      },
    ]);
  });

  it('PING 응답을 기다리는 동안 점검이 여러 번 돌아도 PING은 하나만 보낸다', async () => {
    const subscriber = new FakeSubscriber();
    subscriber.pingResponds = false;
    const { broker } = await startedBroker(subscriber, 1_000);

    // 1초에 PING, 2~5초 점검 4번 — 상한(6초) 전
    await elapse(5_000);
    expect(subscriber.events).toEqual(['ping']);
    expect(broker.isSubscribed).toBe(true);
  });

  it('PING을 기다리는 사이 브로커를 닫으면 그 PING이 거절돼도 다시 붙지 않고 로그도 남기지 않는다', async () => {
    const subscriber = new FakeSubscriber();
    subscriber.pingResponds = false;
    const { broker, logs } = await startedBroker(subscriber);

    await elapse(INTERVAL);
    await broker.close();
    await elapse(60_000);
    expect(subscriber.events).toEqual(['ping', 'unsubscribe', 'close']);
    expect(logs).toEqual([]);
  });

  it('PING과 UNSUBSCRIBE가 모두 답하지 않는 채 닫는 동안 PING 상한이 지나도 다시 붙지 않는다 — 점검을 먼저 멈춘다', async () => {
    const subscriber = new FakeSubscriber();
    subscriber.pingResponds = false;
    subscriber.unsubscribeResponds = false;
    const { broker, logs } = await startedBroker(subscriber);

    // 3초 PING, 7초에 닫기 시작 — UNSUBSCRIBE 상한(12초)을 기다리는 사이 8초에 PING 상한이 지난다
    await elapse(7_000);
    const closing = broker.close();
    await elapse(RESPONSE_TIMEOUT);
    await closing;
    await elapse(60_000);
    expect(subscriber.events).toEqual(['ping', 'unsubscribe', 'close']);
    expect(logs).toEqual([]);
  });

  it('heartbeat가 연결을 닫은 뒤 다시 붙기 전에 닫으면 UNSUBSCRIBE 없이 바로 끝난다 — 닫힌 연결에는 구독이 없다', async () => {
    const subscriber = new FakeSubscriber();
    const { broker, logs } = await startedBroker(subscriber);
    subscriber.pingResponds = false;
    subscriber.connectResponds = false;
    subscriber.unsubscribeResponds = false;

    // 3초 PING → 8초 상한·닫고 연결 시도(멈춤), 9초 점검 전
    await elapse(8_000);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect']);
    expect(broker.isSubscribed).toBe(false);
    let closed = false;
    void broker.close().then(() => {
      closed = true;
    });
    await settle();
    expect(closed).toBe(true);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect', 'close']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
  });

  it('PING이 상한을 넘긴 뒤 다시 붙지 못하면 멈춤 한 줄과 구독 실패 한 줄이 남고 구독은 풀린 상태다', async () => {
    const subscriber = new FakeSubscriber();
    const { broker, logs } = await startedBroker(subscriber);
    subscriber.pingResponds = false;
    subscriber.connectResponds = false;

    // 3초 PING → 8초 상한·닫고 연결 시도 → 9초 점검이 구독 다시 걸기(같은 연결 시도를 기다림) → 14초 상한
    await elapse(8_000);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    await elapse(5_999);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    await elapse(1);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'warn:sync_broker_subscribe_failed']);
    expect(broker.isSubscribed).toBe(false);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect']);
  });

  it('멈춤을 남긴 뒤 끊긴 구독 연결이 다시 붙어도 PING이 오류로 답하면(BUSY) 회복을 남기지 않고, PING에 답한 뒤에 남긴다 (T190)', async () => {
    const subscriber = new FakeSubscriber();
    const { logs } = await startedBroker(subscriber);
    subscriber.pingResponds = false;
    subscriber.connectResponds = false;

    // 3초 PING → 8초 상한·닫고 연결 시도(멈춤) → 13초 그 시도의 상한 → 15초 점검이 끊긴 연결에 connect(같은 시도를 기다림)
    await elapse(15_500);
    expect(subscriber.events).toEqual(['ping', 'close', 'connect']);
    expect(subscriber.connected).toBe(false);

    // 15.5초: 연결은 붙지만(BUSY 중에도 HELLO는 된다) PING은 BUSY 오류로 답한다
    subscriber.pingError = new Error('BUSY Redis is busy running a script');
    subscriber.allowConnect();
    await settle();
    // 붙을 때 브로커가 구독을 다시 거는 것(unsubscribe·subscribe)은 빼고 heartbeat가 보낸 것만 본다
    const heartbeatEvents = subscriber.events.slice(3).filter((event) => !event.endsWith('subscribe'));
    expect(heartbeatEvents).toEqual(['ping', 'close', 'connect']);
    expect(logs.filter((line) => line.startsWith('warn:redis_') || line.startsWith('info:redis_'))).toEqual([
      'warn:redis_connection_unresponsive',
    ]);

    // BUSY가 끝나면 다음 점검의 PING 답으로 회복을 한 줄 남긴다
    subscriber.pingError = null;
    subscriber.pingResponds = true;
    await elapse(INTERVAL);
    expect(logs.filter((line) => line.startsWith('warn:redis_') || line.startsWith('info:redis_'))).toEqual([
      'warn:redis_connection_unresponsive',
      'info:redis_connection_recovered',
    ]);
  });

  it('기동 때 구독 시도가 상한으로 끝난 뒤 다음 점검 전에 연결되면 붙는 즉시 구독을 건다 (T272)', async () => {
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    subscriber.connected = false;
    subscriber.connectResponds = false;
    const { logs, logger } = recordingLogger();
    const { broker } = fakeBroker({ subscriber, interval: INTERVAL, logger });

    const started = broker.start();
    await elapse(RESPONSE_TIMEOUT);
    await started;
    expect(logs).toEqual(['warn:sync_broker_subscribe_failed']);

    // 5.5초: 3초 heartbeat의 connect만 기다리는 중(구독 시도 없음) — 붙으면 onconnect가 구독을 건다.
    // heartbeat는 붙은 연결에 같은 점검에서 PING을 보낸다(T190)
    await elapse(500);
    subscriber.allowConnect();
    await settle();
    expect(subscriber.connected).toBe(true);
    expect(broker.isSubscribed).toBe(true);
    expect(subscriber.events[0]).toBe('connect');
    expect(subscriber.events.slice(1).sort()).toEqual(['ping', 'subscribe', 'unsubscribe']);

    // 6초 점검은 살아 있는 구독을 다시 걸지 않는다. heartbeat는 상한(8초) 전에 붙어 멈춤·회복 줄이 없다
    await elapse(500);
    expect(subscriber.subscribeCalls).toBe(1);
    expect(logs).toEqual(['warn:sync_broker_subscribe_failed', 'info:sync_broker_resubscribed']);
  });

  it('기동 때 연결이 없으면 구독 실패와 멈춤을 한 줄씩 남기고, 연결되면 구독을 걸고 구독과 연결의 회복을 한 줄씩 남긴다', async () => {
    jest.useFakeTimers();
    const subscriber = new FakeSubscriber();
    subscriber.connected = false;
    subscriber.connectResponds = false;
    const { logs, logger } = recordingLogger();
    const { broker } = fakeBroker({ subscriber, interval: INTERVAL, logger });

    const started = broker.start();
    await settle();
    expect(subscriber.events).toEqual(['connect']);
    await elapse(RESPONSE_TIMEOUT);
    await started;
    expect(logs).toEqual(['warn:sync_broker_subscribe_failed']);
    expect(broker.isSubscribed).toBe(false);

    // 3초 heartbeat의 connect는 같은 연결 시도를 기다리다 8초에 상한을 넘긴다
    await elapse(2_999);
    expect(logs).toEqual(['warn:sync_broker_subscribe_failed']);
    await elapse(1);
    expect(logs).toEqual(['warn:sync_broker_subscribe_failed', 'warn:redis_connection_unresponsive']);
    expect(subscriber.events).toEqual(['connect']); // 겹친 연결 시도는 하나

    // 10초: 6초 점검의 구독 다시 걸기와 9초 heartbeat가 같은 연결 시도를 기다리는 중 — 붙으면 둘 다 이어지고,
    // heartbeat는 같은 점검에서 PING 답을 받은 뒤에 회복을 남긴다(T190)
    await elapse(2_000);
    subscriber.allowConnect();
    await settle();
    expect(broker.isSubscribed).toBe(true);
    expect(subscriber.events[0]).toBe('connect');
    expect(subscriber.events.slice(1).sort()).toEqual(['ping', 'subscribe', 'unsubscribe']);
    expect(subscriber.subscribeCalls).toBe(1);
    expect(logs.slice(0, 2)).toEqual(['warn:sync_broker_subscribe_failed', 'warn:redis_connection_unresponsive']);
    expect(logs.slice(2).sort()).toEqual(['info:redis_connection_recovered', 'info:sync_broker_resubscribed']);
  });
});

describe('RedisSyncBroker 구독 연결 PING 상한은 그 PING을 보낸 연결에만 (T192, 테스트 더블)', () => {
  const INTERVAL = 3_000;

  async function busyBroker(subscriber: FakeSubscriber) {
    jest.useFakeTimers();
    const { warnings, logger } = fieldRecordingLogger();
    const infos: string[] = [];
    const { broker } = fakeBroker({
      subscriber,
      interval: INTERVAL,
      logger: { info: (event: string) => infos.push(event), warn: logger.warn },
    });
    await broker.start();
    subscriber.events.length = 0;
    subscriber.pingResponds = false;
    // 3초 heartbeat PING(답 없음) → 3.1초 구독 모드 BUSY로 연결이 닫힌다
    await elapse(INTERVAL + 100);
    subscriber.dropBySubscribeModeError();
    subscriber.pingResponds = true;
    return { broker, warnings, infos };
  }

  it('구독 모드 BUSY로 끊긴 연결을 브로커 점검이 다시 붙여 구독하면, 늦은 PING 상한은 그 새 연결을 닫지 않고 재구독도 한 번뿐이다', async () => {
    const subscriber = new FakeSubscriber();
    const { broker, warnings, infos } = await busyBroker(subscriber);

    // 6초 브로커 점검: connect → 구독을 다시 건다
    await elapse(INTERVAL - 100);
    expect(subscriber.events).toEqual(['ping', 'connect', 'unsubscribe', 'subscribe']);
    expect(broker.isSubscribed).toBe(true);
    expect(infos).toEqual(['sync_broker_resubscribed']);

    // 8초 PING 상한: 멈춤은 남기되 새 연결은 닫지 않는다 → 9초 점검의 PING이 답해 회복
    await elapse(3_000);
    expect(subscriber.events).toEqual(['ping', 'connect', 'unsubscribe', 'subscribe', 'ping']);
    expect(subscriber.subscribeCalls).toBe(2);
    expect(broker.isSubscribed).toBe(true);
    expect(warnings).toEqual([
      {
        event: 'redis_connection_unresponsive',
        fields: { connection: 'sync-subscribe', message: 'redis ping timeout (5000ms)' },
      },
    ]);
    expect(infos).toEqual(['sync_broker_resubscribed', 'redis_connection_recovered']);
  });

  it('구독 모드 BUSY로 끊긴 연결을 브로커가 다시 붙이는 중에 PING 상한이 지나도 그 연결 시도를 끊지 않아 구독 실패가 남지 않는다', async () => {
    const subscriber = new FakeSubscriber();
    subscriber.connectResponds = false;
    const { broker, warnings, infos } = await busyBroker(subscriber);

    // 6초 브로커 점검이 connect를 시작한다(아직 붙지 않음) → 8초 PING 상한
    await elapse(4_900);
    expect(subscriber.events).toEqual(['ping', 'connect']);
    expect(warnings.map(({ event }) => event)).toEqual(['redis_connection_unresponsive']);

    // 9.5초: 그 시도가 붙는다 — 브로커가 구독을 다시 건다
    await elapse(1_500);
    subscriber.allowConnect();
    await settle();
    expect(broker.isSubscribed).toBe(true);
    // 9초 heartbeat 점검도 같은 연결 시도를 기다리다 붙은 뒤 PING을 보낸다(브로커의 구독과 순서는 정해지지 않는다)
    expect(subscriber.events.filter((event) => event !== 'ping')).toEqual(['connect', 'unsubscribe', 'subscribe']);
    expect(subscriber.events.filter((event) => event === 'ping')).toHaveLength(2);
    expect(subscriber.subscribeCalls).toBe(2);
    expect([...infos].sort()).toEqual(['redis_connection_recovered', 'sync_broker_resubscribed']);

    await elapse(10_000);
    expect(warnings.map(({ event }) => event)).toEqual(['redis_connection_unresponsive']);
    expect(subscriber.events).not.toContain('close');
  });

  it('닫은 뒤에는 구독 연결이 다시 붙어도 구독을 다시 걸지 않는다 — onconnect를 비운다', async () => {
    const { broker, subscriber } = fakeBroker();
    await broker.start();
    expect(subscriber.onconnect).not.toBeNull();
    await broker.close();
    expect(subscriber.onconnect).toBeNull();
    subscriber.events.length = 0;
    subscriber.reconnect();
    await settle();
    expect(subscriber.events).toEqual([]);
    expect(subscriber.subscribeCalls).toBe(1);
  });
});

describe('RedisSyncBroker 경고 제한 (T186, 테스트 더블)', () => {
  it('구독 실패와 발행 실패가 같은 순간 둘 다 나면 각자 한 줄씩 남는다', async () => {
    const subscriber = new FakeSubscriber();
    subscriber.failNext = 1;
    const { logs, logger } = recordingLogger();
    const { broker } = fakeBroker({ subscriber, logger, publishFails: true });
    await broker.start();
    broker.notify('u1');
    await settle();
    expect(logs).toEqual(['warn:sync_broker_subscribe_failed', 'warn:sync_broker_publish_failed']);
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

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await Bun.sleep(10);
  }
  return predicate();
}

describe('createSyncBroker', () => {
  it('REDIS_URL이 없으면 인메모리 브로커이고, 던진 리스너를 받은 로거에 남긴다', async () => {
    const { logs, logger } = recordingLogger();
    const { broker, backend } = await createSyncBroker({ redisUrl: null, logger });
    expect(backend).toBe('memory');
    expect(broker).toBeInstanceOf(InMemorySyncBroker);
    broker.subscribe('u1', () => {
      throw new Error('boom');
    });
    broker.notify('u1');
    expect(logs).toEqual(['warn:sync_broker_listener_failed']);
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
    // 구독 시도가 구독 연결 응답 상한(5초) 뒤 포기한 다음 close가 돈다.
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

async function numsubOf(admin: RedisClient, channel: string): Promise<number> {
  const [, count] = (await admin.send('PUBSUB', ['NUMSUB', channel])) as [string, number];
  return Number(count);
}

describe.skipIf(!redisTestUrl)('RedisSyncBroker (Redis)', () => {
  function realBroker(
    channel: string,
    { subscriberUrl = redisTestUrl ?? '', logger = silent as RedisSyncBrokerDeps['logger'] } = {},
  ) {
    const broker = new RedisSyncBroker({
      publisher: new RedisClient(redisTestUrl ?? ''),
      subscriber: new RedisClient(subscriberUrl),
      logger,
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
    expect(await numsubOf(admin, channel)).toBe(2);
    a.notify('u1');
    expect(await waitFor(() => bSignals === 2)).toBe(true);
  });

  it('첫 SUBSCRIBE의 답을 받지 못해 새로 붙어 다시 건 구독도 메시지를 한 번만 받는다 (T272)', async () => {
    const channel = `sync-test-${crypto.randomUUID()}`;
    const proxy = startFreezableProxy(redisTestUrl ?? '');
    const subscriber = new RedisClient(proxy.url);
    await subscriber.connect();
    const broker = new RedisSyncBroker({
      publisher: new RedisClient(redisTestUrl ?? ''),
      subscriber,
      logger: silent,
      channel,
      resubscribeCheckIntervalMs: 1_000,
      resubscribeSignalSpreadMs: 1,
    });
    cleanups.push(() => broker.close());
    cleanups.push(async () => proxy.stop());

    proxy.holdExisting();
    await broker.start();
    expect(broker.isSubscribed).toBe(false);
    const revoked: string[] = [];
    broker.onSessionsRevoked((userId) => revoked.push(userId));
    expect(await waitFor(() => broker.isSubscribed, 8_000)).toBe(true);

    const admin = await testRedis();
    await admin.publish(channel, JSON.stringify({ v: 1, type: 'revoked', userId: 'u1', origin: 'instance-other' }));
    expect(await waitFor(() => revoked.length > 0)).toBe(true);
    await Bun.sleep(100);
    expect(revoked).toEqual(['u1']);
  }, 15_000);

  it('구독 연결이 응답하지 않으면(반쯤 열린 연결) PING으로 알아차리고 새로 붙어 구독을 복구한다 (T183·T189)', async () => {
    const channel = `sync-test-${crypto.randomUUID()}`;
    const proxy = startFreezableProxy(redisTestUrl ?? '');
    const { logs, logger } = recordingLogger();
    const a = realBroker(channel);
    const b = realBroker(channel, { subscriberUrl: proxy.url, logger });
    cleanups.push(async () => proxy.stop()); // 브로커를 먼저 닫고 프록시를 닫는다
    await a.start();
    await b.start();
    let bSignals = 0;
    b.subscribe('u1', () => {
      bSignals += 1;
    });

    const dropped = proxy.freezeExisting();
    a.notify('u1'); // 얼린 연결로는 닿지 않는다
    expect(await waitFor(() => dropped() > 0)).toBe(true); // 점검 PING이 얼린 연결로 나갔다
    expect(b.isSubscribed).toBe(true); // 응답이 없어도 아직은 연결돼 보인다

    // PING 상한(5초) 뒤 닫고 새로 붙어 재구독 → 따라잡기 신호 1회
    expect(await waitFor(() => bSignals === 1 && b.isSubscribed, 8_000)).toBe(true);
    // 다음 점검의 PING에 새 연결이 답하면 회복 한 줄(T189)
    expect(await waitFor(() => logs.includes('info:redis_connection_recovered'))).toBe(true);
    expectReconnectedOnce(logs);

    a.notify('u1');
    expect(await waitFor(() => bSignals === 2)).toBe(true);
    await Bun.sleep(100);
    expect(bSignals).toBe(2); // 같은 메시지를 두 번 받지 않는다

    // 옛 연결은 서버에서도 사라진다 — a와 b의 새 연결만 남는다
    const admin = await testRedis();
    const deadline = Date.now() + 3_000;
    let subscribers = await numsubOf(admin, channel);
    while (subscribers !== 2 && Date.now() < deadline) {
      await Bun.sleep(20);
      subscribers = await numsubOf(admin, channel);
    }
    expect(subscribers).toBe(2);
  }, 15_000);

  it('PING을 기다리는 사이 서버가 구독 연결을 끊어도 구독은 한 번만 다시 걸린다 (T183·T189)', async () => {
    const channel = `sync-test-${crypto.randomUUID()}`;
    const proxy = startFreezableProxy(redisTestUrl ?? '');
    const { logs, logger } = recordingLogger();
    const b = realBroker(channel, { subscriberUrl: proxy.url, logger });
    cleanups.push(async () => proxy.stop()); // 브로커를 먼저 닫고 프록시를 닫는다
    await b.start();
    const bRevoked: string[] = [];
    b.onSessionsRevoked((userId) => bRevoked.push(userId));

    const dropped = proxy.freezeExisting();
    expect(await waitFor(() => dropped() > 0)).toBe(true); // 점검 PING이 응답을 기다린다
    const admin = await testRedis();
    await admin.send('CLIENT', ['KILL', 'TYPE', 'pubsub']);
    expect(await waitFor(() => logs.includes('info:sync_broker_resubscribed') && b.isSubscribed)).toBe(true);

    const message = JSON.stringify({ v: 1, type: 'revoked', userId: 'u1', origin: 'instance-other' });
    await admin.publish(channel, message);
    expect(await waitFor(() => bRevoked.length === 1)).toBe(true);
    await Bun.sleep(100);
    expect(bRevoked).toEqual(['u1']);
    expect(await numsubOf(admin, channel)).toBe(1);
    expect(await waitFor(() => logs.includes('info:redis_connection_recovered'))).toBe(true);
    expectReconnectedOnce(logs);
  }, 15_000);
});
