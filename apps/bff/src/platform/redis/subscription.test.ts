import { afterEach, describe, expect, it, jest } from 'bun:test';
import { RedisClient } from 'bun';
import { elapse, settle } from '#bff/platform/fake-time';
import { errorMessage } from '#bff/platform/logging';
import { FakeSubscriber } from '#bff/platform/redis/fake-subscriber';
import { RedisSubscription, type SubscriberClient } from '#bff/platform/redis/subscription';
import { numsubOf, redisTestUrl, startFreezableProxy, testRedis, waitFor } from '#bff/platform/redis/testing';

// 점검 시각(3·6·9초…)과 PING 상한이 끝나는 시각(3+5=8초)이 겹치지 않게 고른 주기
const INTERVAL = 3_000;
const RESPONSE_TIMEOUT = 5_000;

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  jest.useRealTimers();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function recordedSubscription<Client extends SubscriberClient>(
  client: Client,
  { checkIntervalMs = INTERVAL, channel = 'sync' } = {},
) {
  const happened: string[] = [];
  const received: string[] = [];
  const subscription = new RedisSubscription({
    client,
    channel,
    connectionName: 'sync-subscribe',
    logger: {
      info: (event, fields) => happened.push(`${event}: ${fields?.connection}`),
      warn: (event, fields) => happened.push(`${event}: ${fields?.connection}, ${fields?.message}`),
    },
    checkIntervalMs,
    onMessage: (raw) => received.push(raw),
    onSubscribed: ({ atStartup }) => happened.push(atStartup ? 'subscribed at startup' : 'subscribed again'),
    onFailed: (error) => happened.push(`failed: ${errorMessage(error)}`),
  });
  cleanups.push(() => subscription.close());
  return { subscription, client, happened, received };
}

async function started(client = new FakeSubscriber(), checkIntervalMs = INTERVAL) {
  jest.useFakeTimers();
  const recorded = recordedSubscription(client, { checkIntervalMs });
  await recorded.subscription.start();
  expect(recorded.happened).toEqual(['subscribed at startup']);
  recorded.happened.length = 0;
  client.events.length = 0;
  return recorded;
}

const UNRESPONSIVE = 'redis_connection_unresponsive: sync-subscribe, redis ping timeout (5000ms)';
const RECOVERED = 'redis_connection_recovered: sync-subscribe';

describe('RedisSubscription — 구독 걸기 (테스트 더블)', () => {
  it('처음부터 구독이 걸린 기동은 SUBSCRIBE 하나만 보낸다 (T272)', async () => {
    const client = new FakeSubscriber();
    client.connected = false;
    const { subscription, happened } = recordedSubscription(client);
    await subscription.start();
    await settle();
    expect(subscription.live).toBe(true);
    expect(client.events).toEqual(['connect', 'subscribe']);
    expect(happened).toEqual(['subscribed at startup']);
  });

  it('기동 때 구독이 실패해도 던지지 않고, 다음 점검에 다시 건다 (T272)', async () => {
    jest.useFakeTimers();
    const client = new FakeSubscriber();
    client.failNext = 1;
    const { subscription, happened } = recordedSubscription(client);
    await subscription.start();
    await elapse(INTERVAL - 1);
    expect(subscription.live).toBe(false);
    expect(happened).toEqual(['failed: connection refused']);
    await elapse(1);
    expect(subscription.live).toBe(true);
    expect(happened).toEqual(['failed: connection refused', 'subscribed again']);
  });

  it('첫 SUBSCRIBE가 답하지 않으면 5초 뒤 실패를 알리고 기동을 마치며, 늦은 답 뒤에는 메시지를 받고 다음 점검에 비우고 다시 건다 (T272)', async () => {
    jest.useFakeTimers();
    const client = new FakeSubscriber();
    client.subscribeResponds = false;
    const { subscription, happened, received } = recordedSubscription(client, { checkIntervalMs: 6_000 });
    let startedUp = false;
    void subscription.start().then(() => {
      startedUp = true;
    });

    await elapse(RESPONSE_TIMEOUT - 1);
    expect(startedUp).toBe(false);
    expect(happened).toEqual([]);
    await elapse(1);
    expect(startedUp).toBe(true);
    expect(subscription.live).toBe(false);
    expect(happened).toEqual(['failed: redis subscribe timeout (5000ms)']);

    client.allowSubscribe();
    await settle();
    expect(subscription.live).toBe(false);
    client.listener?.('늦은 답 뒤의 메시지', 'sync');
    expect(received).toEqual(['늦은 답 뒤의 메시지']);
    await elapse(1_000);
    expect(subscription.live).toBe(true);
    expect(client.events.filter((event) => event !== 'ping')).toEqual(['subscribe', 'unsubscribe', 'subscribe']);
  });

  it('비울 구독이 없으면 그 자리에서 바로 다시 건다 — 한 박자 늦으면 답이 없는 동안 점검을 하나씩 거른다 (T320)', async () => {
    const { client } = await started();
    client.inSubscriberMode = false;
    client.reconnect();
    expect(client.events).toEqual(['unsubscribe', 'subscribe']);
  });

  it('기동 때 구독 시도가 상한으로 끝난 뒤 다음 점검 전에 연결되면 붙는 즉시 구독을 건다 (T272)', async () => {
    jest.useFakeTimers();
    const client = new FakeSubscriber();
    client.connected = false;
    client.connectResponds = false;
    const { subscription, happened } = recordedSubscription(client);

    const startup = subscription.start();
    await elapse(RESPONSE_TIMEOUT);
    await startup;
    expect(happened).toEqual(['failed: redis connect timeout (5000ms)']);

    // 5.5초: 3초 heartbeat의 connect만 기다리는 중(구독 시도 없음) — 붙으면 onconnect가 구독을 건다.
    // heartbeat는 붙은 연결에 같은 점검에서 PING을 보낸다(T190)
    await elapse(500);
    client.allowConnect();
    await settle();
    expect(client.connected).toBe(true);
    expect(subscription.live).toBe(true);
    expect(client.events[0]).toBe('connect');
    expect(client.events.slice(1).sort()).toEqual(['ping', 'subscribe', 'unsubscribe']);

    // 6초 점검은 살아 있는 구독을 다시 걸지 않는다. heartbeat는 상한(8초) 전에 붙어 멈춤·회복 줄이 없다
    await elapse(500);
    expect(client.subscribeCalls).toBe(1);
    expect(happened).toEqual(['failed: redis connect timeout (5000ms)', 'subscribed again']);
  });

  it('기동 때 연결이 없으면 구독 실패와 멈춤을 하나씩 알리고, 연결되면 구독을 걸고 구독과 연결의 회복을 하나씩 알린다', async () => {
    jest.useFakeTimers();
    const client = new FakeSubscriber();
    client.connected = false;
    client.connectResponds = false;
    const { subscription, happened } = recordedSubscription(client);
    const failed = 'failed: redis connect timeout (5000ms)';
    const unresponsive = 'redis_connection_unresponsive: sync-subscribe, redis connect timeout (5000ms)';

    const startup = subscription.start();
    await settle();
    expect(client.events).toEqual(['connect']);
    await elapse(RESPONSE_TIMEOUT);
    await startup;
    expect(happened).toEqual([failed]);
    expect(subscription.live).toBe(false);

    // 3초 heartbeat의 connect는 같은 연결 시도를 기다리다 8초에 상한을 넘긴다
    await elapse(2_999);
    expect(happened).toEqual([failed]);
    await elapse(1);
    expect(happened).toEqual([failed, unresponsive]);
    expect(client.events).toEqual(['connect']); // 겹친 연결 시도는 하나

    // 10초: 6초 점검의 구독 다시 걸기와 9초 heartbeat가 같은 연결 시도를 기다리는 중 — 붙으면 둘 다 이어지고,
    // heartbeat는 같은 점검에서 PING 답을 받은 뒤에 회복을 남긴다(T190)
    await elapse(2_000);
    client.allowConnect();
    await settle();
    expect(subscription.live).toBe(true);
    expect(client.events[0]).toBe('connect');
    expect(client.events.slice(1).sort()).toEqual(['ping', 'subscribe', 'unsubscribe']);
    expect(client.subscribeCalls).toBe(1);
    expect(happened.slice(0, 2)).toEqual([failed, unresponsive]);
    expect(happened.slice(2).sort()).toEqual([RECOVERED, 'subscribed again']);
  });
});

describe('RedisSubscription — 닫기 (테스트 더블)', () => {
  it('구독을 다시 거는 사이 닫으면 늦은 답이 와도 알리지 않는다 (T272)', async () => {
    const { subscription, client, happened } = await started();
    client.subscribeResponds = false;
    client.reconnect();
    await settle();
    await subscription.close();
    client.allowSubscribe();
    await elapse(60_000);
    expect(subscription.live).toBe(false);
    expect(happened).toEqual([]);
  });

  it('닫은 뒤에는 구독 연결이 다시 붙어도 구독을 다시 걸지 않는다 — onconnect를 비운다', async () => {
    const { subscription, client } = await started();
    expect(client.onconnect).not.toBeNull();
    await subscription.close();
    expect(client.onconnect).toBeNull();
    client.events.length = 0;
    client.reconnect();
    await settle();
    expect(client.events).toEqual([]);
    expect(client.subscribeCalls).toBe(1);
  });

  it('PING을 기다리는 사이 닫으면 그 PING이 거절돼도 다시 붙지 않고 아무것도 남기지 않는다', async () => {
    const { subscription, client, happened } = await started();
    client.pingResponds = false;

    await elapse(INTERVAL);
    await subscription.close();
    await elapse(60_000);
    expect(client.events).toEqual(['ping', 'unsubscribe', 'close']);
    expect(happened).toEqual([]);
  });

  it('PING과 UNSUBSCRIBE가 모두 답하지 않는 채 닫는 동안 PING 상한이 지나도 다시 붙지 않는다 — 점검을 먼저 멈춘다', async () => {
    const { subscription, client, happened } = await started();
    client.pingResponds = false;
    client.unsubscribeResponds = false;

    // 3초 PING, 7초에 닫기 시작 — UNSUBSCRIBE 상한(12초)을 기다리는 사이 8초에 PING 상한이 지난다
    await elapse(7_000);
    const closing = subscription.close();
    await elapse(RESPONSE_TIMEOUT);
    await closing;
    await elapse(60_000);
    expect(client.events).toEqual(['ping', 'unsubscribe', 'close']);
    expect(happened).toEqual([]);
  });

  it('heartbeat가 연결을 닫은 뒤 다시 붙기 전에 닫으면 UNSUBSCRIBE 없이 바로 끝난다 — 닫힌 연결에는 구독이 없다', async () => {
    const { subscription, client, happened } = await started();
    client.pingResponds = false;
    client.connectResponds = false;
    client.unsubscribeResponds = false;

    // 3초 PING → 8초 상한·닫고 연결 시도(멈춤), 9초 점검 전
    await elapse(8_000);
    expect(client.events).toEqual(['ping', 'close', 'connect']);
    expect(subscription.live).toBe(false);
    let closed = false;
    void subscription.close().then(() => {
      closed = true;
    });
    await settle();
    expect(closed).toBe(true);
    expect(client.events).toEqual(['ping', 'close', 'connect', 'close']);
    expect(happened).toEqual([UNRESPONSIVE]);
  });
});

describe('RedisSubscription — 연결 점검 (T183·T189, 테스트 더블)', () => {
  it('PING이 상한 안에 오지 않으면 연결을 닫고 다시 붙어 구독을 다시 걸고, 새 연결이 답하면 회복을 남긴다', async () => {
    const { subscription, client, happened } = await started();
    client.pingResponds = false;

    await elapse(INTERVAL);
    expect(client.events).toEqual(['ping']);
    await elapse(RESPONSE_TIMEOUT - 1);
    expect(client.events).toEqual(['ping']);
    expect(subscription.live).toBe(true);

    client.pingResponds = true;
    await elapse(1);
    expect(subscription.live).toBe(true);
    expect(client.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'subscribe']);
    expect(happened).toEqual([UNRESPONSIVE, 'subscribed again']);

    // 9초 점검의 PING에 답하면 회복을 한 줄 남긴다
    await elapse(1_000);
    expect(client.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'subscribe', 'ping']);
    expect(happened).toEqual([UNRESPONSIVE, 'subscribed again', RECOVERED]);
    await elapse(60_000);
    expect(happened).toHaveLength(3);
  });

  it('새 연결의 PING 답이 재구독보다 먼저 와도 구독은 아직 풀린 상태이고, 다시 걸린 것은 재구독 뒤에 한 번 알린다 (T271)', async () => {
    const { subscription, client, happened } = await started();
    client.pingResponds = false;

    await elapse(INTERVAL + RESPONSE_TIMEOUT - 1);
    client.unsubscribeResponds = false;
    client.subscribeResponds = false;
    await elapse(1_001);
    expect(client.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'ping']);
    client.allowUnsubscribe();
    client.allowPing();
    await settle();
    expect(client.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'ping', 'subscribe']);
    expect(happened).toEqual([UNRESPONSIVE, RECOVERED]);
    expect(subscription.live).toBe(false);

    await elapse(1_000);
    expect(happened).toHaveLength(2);
    client.allowSubscribe();
    await settle();
    expect(subscription.live).toBe(true);
    await elapse(60_000);
    expect(happened).toEqual([UNRESPONSIVE, RECOVERED, 'subscribed again']);
  });

  it('PING이 바로 오면 연결을 그대로 두고 아무것도 알리지 않는다 — PING은 점검 주기마다 하나뿐이다', async () => {
    const { subscription, client, happened } = await started();

    await elapse(INTERVAL - 1);
    expect(client.events).toEqual([]);
    await elapse(1);
    expect(client.events).toEqual(['ping']);
    await elapse(INTERVAL * 2);
    expect(client.events).toEqual(['ping', 'ping', 'ping']);
    await elapse(60_000);
    expect(happened).toEqual([]);
    expect(subscription.live).toBe(true);
  });

  it('start 전에는 구독 연결에 PING을 보내지 않는다 — 점검은 start에서 시작한다', async () => {
    jest.useFakeTimers();
    const { client, happened } = recordedSubscription(new FakeSubscriber());

    await elapse(INTERVAL * 3);
    expect(client.events).toEqual([]);
    expect(happened).toEqual([]);
  });

  it('PING이 오류로 답하면(BUSY) 바로 닫고 다시 붙어 구독을 다시 건다', async () => {
    const { subscription, client, happened } = await started();
    client.pingError = new Error('BUSY Redis is busy running a script');

    await elapse(INTERVAL);
    expect(client.events).toEqual(['ping', 'close', 'connect', 'unsubscribe', 'subscribe']);
    expect(subscription.live).toBe(true);
    expect(happened).toEqual([
      'redis_connection_unresponsive: sync-subscribe, BUSY Redis is busy running a script',
      'subscribed again',
    ]);
  });

  it('PING 응답을 기다리는 동안 점검이 여러 번 돌아도 PING은 하나만 보낸다', async () => {
    const { subscription, client } = await started(new FakeSubscriber(), 1_000);
    client.pingResponds = false;

    // 1초에 PING, 2~5초 점검 4번 — 상한(6초) 전
    await elapse(5_000);
    expect(client.events).toEqual(['ping']);
    expect(subscription.live).toBe(true);
  });

  it('PING이 상한을 넘긴 뒤 다시 붙지 못하면 멈춤 하나와 구독 실패 하나를 알리고 구독은 풀린 상태다', async () => {
    const { subscription, client, happened } = await started();
    client.pingResponds = false;
    client.connectResponds = false;

    // 3초 PING → 8초 상한·닫고 연결 시도 → 9초 점검이 구독 다시 걸기(같은 연결 시도를 기다림) → 14초 상한
    await elapse(8_000);
    expect(client.events).toEqual(['ping', 'close', 'connect']);
    expect(happened).toEqual([UNRESPONSIVE]);
    await elapse(5_999);
    expect(happened).toEqual([UNRESPONSIVE]);
    await elapse(1);
    expect(happened).toEqual([UNRESPONSIVE, 'failed: redis connect timeout (5000ms)']);
    expect(subscription.live).toBe(false);
    expect(client.events).toEqual(['ping', 'close', 'connect']);
  });

  it('멈춤을 남긴 뒤 끊긴 구독 연결이 다시 붙어도 PING이 오류로 답하면(BUSY) 회복을 남기지 않고, PING에 답한 뒤에 남긴다 (T190)', async () => {
    const { client, happened } = await started();
    const heartbeatLines = () => happened.filter((line) => line.startsWith('redis_connection_'));
    client.pingResponds = false;
    client.connectResponds = false;

    // 3초 PING → 8초 상한·닫고 연결 시도(멈춤) → 13초 그 시도의 상한 → 15초 점검이 끊긴 연결에 connect(같은 시도를 기다림)
    await elapse(15_500);
    expect(client.events).toEqual(['ping', 'close', 'connect']);
    expect(client.connected).toBe(false);

    // 15.5초: 연결은 붙지만(BUSY 중에도 HELLO는 된다) PING은 BUSY 오류로 답한다
    client.pingError = new Error('BUSY Redis is busy running a script');
    client.allowConnect();
    await settle();
    // 붙을 때 구독을 다시 거는 것(unsubscribe·subscribe)은 빼고 heartbeat가 보낸 것만 본다
    const heartbeatEvents = client.events.slice(3).filter((event) => !event.endsWith('subscribe'));
    expect(heartbeatEvents).toEqual(['ping', 'close', 'connect']);
    expect(heartbeatLines()).toEqual([UNRESPONSIVE]);

    // BUSY가 끝나면 다음 점검의 PING 답으로 회복을 한 줄 남긴다
    client.pingError = null;
    client.pingResponds = true;
    await elapse(INTERVAL);
    expect(heartbeatLines()).toEqual([UNRESPONSIVE, RECOVERED]);
  });
});

describe('RedisSubscription — PING 상한은 그 PING을 보낸 연결에만 (T192, 테스트 더블)', () => {
  async function droppedByBusy(client: FakeSubscriber) {
    const recorded = await started(client);
    client.pingResponds = false;
    // 3초 heartbeat PING(답 없음) → 3.1초 구독 모드 BUSY로 연결이 닫힌다
    await elapse(INTERVAL + 100);
    client.dropBySubscribeModeError();
    client.pingResponds = true;
    return recorded;
  }

  it('구독 모드 BUSY로 끊긴 연결을 점검이 다시 붙여 구독하면, 늦은 PING 상한은 그 새 연결을 닫지 않고 재구독도 한 번뿐이다', async () => {
    const { subscription, client, happened } = await droppedByBusy(new FakeSubscriber());

    // 6초 점검: connect → 구독을 다시 건다
    await elapse(INTERVAL - 100);
    expect(client.events).toEqual(['ping', 'connect', 'unsubscribe', 'subscribe']);
    expect(subscription.live).toBe(true);
    expect(happened).toEqual(['subscribed again']);

    // 8초 PING 상한: 멈춤은 남기되 새 연결은 닫지 않는다 → 9초 점검의 PING이 답해 회복
    await elapse(3_000);
    expect(client.events).toEqual(['ping', 'connect', 'unsubscribe', 'subscribe', 'ping']);
    expect(client.subscribeCalls).toBe(2);
    expect(subscription.live).toBe(true);
    expect(happened).toEqual(['subscribed again', UNRESPONSIVE, RECOVERED]);
  });

  it('구독 모드 BUSY로 끊긴 연결을 다시 붙이는 중에 PING 상한이 지나도 그 연결 시도를 끊지 않아 구독 실패가 남지 않는다', async () => {
    const client = new FakeSubscriber();
    client.connectResponds = false;
    const { subscription, happened } = await droppedByBusy(client);

    // 6초 점검이 connect를 시작한다(아직 붙지 않음) → 8초 PING 상한
    await elapse(4_900);
    expect(client.events).toEqual(['ping', 'connect']);
    expect(happened).toEqual([UNRESPONSIVE]);

    // 9.5초: 그 시도가 붙는다 — 구독을 다시 건다
    await elapse(1_500);
    client.allowConnect();
    await settle();
    expect(subscription.live).toBe(true);
    // 9초 heartbeat 점검도 같은 연결 시도를 기다리다 붙은 뒤 PING을 보낸다(구독과 순서는 정해지지 않는다)
    expect(client.events.filter((event) => event !== 'ping')).toEqual(['connect', 'unsubscribe', 'subscribe']);
    expect(client.events.filter((event) => event === 'ping')).toHaveLength(2);
    expect(client.subscribeCalls).toBe(2);

    await elapse(10_000);
    expect(happened.slice(0, 1)).toEqual([UNRESPONSIVE]);
    expect(happened.slice(1).sort()).toEqual([RECOVERED, 'subscribed again']);
    expect(client.events).not.toContain('close');
  });
});

describe.skipIf(!redisTestUrl)('RedisSubscription (Redis)', () => {
  function throughProxy({ checkIntervalMs = 100 } = {}) {
    const proxy = startFreezableProxy(redisTestUrl ?? '');
    const channel = `sync-test-${crypto.randomUUID()}`;
    const recorded = recordedSubscription(new RedisClient(proxy.url), { checkIntervalMs, channel });
    cleanups.push(async () => proxy.stop()); // 구독을 먼저 닫고 프록시를 닫는다
    return { ...recorded, proxy, channel };
  }

  async function expectReceivedOnce(admin: RedisClient, channel: string, received: string[]) {
    await admin.publish(channel, '메시지');
    expect(await waitFor(() => received.length > 0)).toBe(true);
    await Bun.sleep(100);
    expect(received).toEqual(['메시지']);
  }

  it('첫 SUBSCRIBE의 답을 받지 못해 새로 붙어 다시 건 구독도 메시지를 한 번만 받는다 (T272)', async () => {
    const { subscription, client, received, proxy, channel } = throughProxy({ checkIntervalMs: 1_000 });
    await client.connect();
    proxy.holdExisting();
    await subscription.start();
    expect(subscription.live).toBe(false);
    expect(await waitFor(() => subscription.live, 8_000)).toBe(true);
    await expectReceivedOnce(await testRedis(), channel, received);
  }, 15_000);

  it('구독 연결이 응답하지 않으면(반쯤 열린 연결) PING으로 알아차리고 새로 붙어 구독을 복구한다 (T183·T189)', async () => {
    const { subscription, happened, received, proxy, channel } = throughProxy();
    const admin = await testRedis();
    await subscription.start();
    happened.length = 0;

    const dropped = proxy.freezeExisting();
    await admin.publish(channel, '얼린 연결로는 닿지 않는다');
    expect(await waitFor(() => dropped() > 0)).toBe(true); // 점검 PING이 얼린 연결로 나갔다
    expect(subscription.live).toBe(true); // 응답이 없어도 아직은 연결돼 보인다

    // PING 상한(5초) 뒤 닫고 새로 붙어 재구독 → 다음 점검의 PING에 새 연결이 답하면 회복 한 줄(T189)
    expect(await waitFor(() => happened.length === 3, 8_000)).toBe(true);
    expect(subscription.live).toBe(true);
    expect(happened[0]).toBe(UNRESPONSIVE);
    expect(happened.slice(1).sort()).toEqual([RECOVERED, 'subscribed again']);
    await expectReceivedOnce(admin, channel, received);

    // 옛 연결은 서버에서도 사라진다 — 새 연결만 남는다
    const deadline = Date.now() + 3_000;
    while ((await numsubOf(admin, channel)) !== 1 && Date.now() < deadline) await Bun.sleep(20);
    expect(await numsubOf(admin, channel)).toBe(1);
  }, 15_000);

  it('PING을 기다리는 사이 서버가 구독 연결을 끊어도 구독은 한 번만 다시 걸린다 (T183·T189)', async () => {
    const { subscription, happened, received, proxy, channel } = throughProxy();
    const admin = await testRedis();
    await subscription.start();
    happened.length = 0;

    const dropped = proxy.freezeExisting();
    expect(await waitFor(() => dropped() > 0)).toBe(true); // 점검 PING이 응답을 기다린다
    await admin.send('CLIENT', ['KILL', 'TYPE', 'pubsub']);
    expect(await waitFor(() => happened.includes('subscribed again') && subscription.live)).toBe(true);

    await expectReceivedOnce(admin, channel, received);
    expect(await numsubOf(admin, channel)).toBe(1);
    expect(await waitFor(() => happened.includes(RECOVERED))).toBe(true);
    expect(happened.map((line) => line.split(':')[0]).sort()).toEqual([
      'redis_connection_recovered',
      'redis_connection_unresponsive',
      'subscribed again',
    ]);
  }, 15_000);
});
