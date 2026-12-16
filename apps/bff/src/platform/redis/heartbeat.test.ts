import { afterEach, describe, expect, it, jest } from 'bun:test';
import { type HeartbeatClient, startHeartbeat } from '#bff/platform/redis/heartbeat';

// 점검 시각(3·6·9초…)과 응답 상한이 끝나는 시각(3+5=8초)이 겹치지 않게 고른 주기
const INTERVAL = 3_000;
const TIMEOUT = 5_000;

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  jest.useRealTimers();
});

/**
 * 명령 연결 테스트 더블 — PING·connect가 답하거나 답하지 않는 연결을 흉내 낸다.
 * Bun RedisClient처럼 닫으면 대기 중인 PING을 거절하고 connected가 false가 된다.
 */
class FakeClient implements HeartbeatClient {
  connected = true;
  pingResponds = true;
  /** PING이 이 오류로 바로 답한다(예: BUSY) */
  pingError: Error | null = null;
  connectResponds = true;
  readonly events: string[] = [];
  private readonly pendingPings = new Set<{ resolve: (value: 'PONG') => void; reject: (error: Error) => void }>();
  private readonly pendingConnects = new Set<() => void>();
  ping(): Promise<'PONG'> {
    this.events.push('ping');
    if (this.pingError) return Promise.reject(this.pingError);
    if (this.pingResponds) return Promise.resolve('PONG');
    return new Promise((resolve, reject) => this.pendingPings.add({ resolve, reject }));
  }
  connect(): Promise<void> {
    this.events.push('connect');
    if (!this.connectResponds) return new Promise((resolve) => this.pendingConnects.add(resolve));
    this.connected = true;
    return Promise.resolve();
  }
  /** 멈춰 있던 연결 시도가 붙는다 — 그 시도를 기다리던 호출이 이행하고, 다음 시도부터는 바로 붙는다 */
  allowConnect(): void {
    this.connectResponds = true;
    this.connected = true;
    for (const resolve of this.pendingConnects) resolve();
    this.pendingConnects.clear();
  }
  close(): void {
    this.events.push('close');
    this.connected = false;
    for (const { reject } of this.pendingPings) reject(new Error('Connection closed'));
    this.pendingPings.clear();
  }
  /** 기다리던 PING에 늦게 답한다 */
  answerPendingPings(): void {
    for (const { resolve } of this.pendingPings) resolve('PONG');
    this.pendingPings.clear();
  }
}

/** 대기 중인 promise 연쇄를 끝까지 흘려보낸다(가짜 타이머 테스트에서 시간을 움직인 뒤) */
async function settle(): Promise<void> {
  for (let tick = 0; tick < 100; tick += 1) await Promise.resolve();
}

/** 가짜 시간을 100ms씩 움직이며 그 사이 promise 연쇄를 흘려보낸다 — 실제 이벤트 루프처럼 */
async function elapse(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 100) {
    jest.advanceTimersByTime(Math.min(100, left));
    await settle();
  }
}

function started(client = new FakeClient(), intervalMs = INTERVAL) {
  jest.useFakeTimers();
  const logs: string[] = [];
  const fields: Record<string, unknown>[] = [];
  const logger = {
    info: (event: string, data?: Record<string, unknown>) => {
      logs.push(`info:${event}`);
      fields.push(data ?? {});
    },
    warn: (event: string, data?: Record<string, unknown>) => {
      logs.push(`warn:${event}`);
      fields.push(data ?? {});
    },
  };
  const heartbeat = startHeartbeat(client, { name: 'rate-limit', logger, intervalMs, timeoutMs: TIMEOUT });
  stops.push(heartbeat.stop);
  return { client, logs, fields, heartbeat };
}

describe('startHeartbeat (T184)', () => {
  it('PING이 상한 안에 오지 않으면 연결을 닫고 바로 다시 붙으며, 멈춤을 연결 이름과 함께 남긴다', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    const { logs, fields } = started(client);

    await elapse(INTERVAL);
    expect(client.events).toEqual(['ping']);
    await elapse(TIMEOUT - 1);
    expect(client.events).toEqual(['ping']);
    expect(logs).toEqual([]);

    await elapse(1);
    expect(client.events).toEqual(['ping', 'close', 'connect']);
    expect(client.connected).toBe(true);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    expect(fields).toEqual([{ connection: 'rate-limit', message: 'redis ping timeout (5000ms)' }]);
  });

  it('PING이 바로 오면 연결을 그대로 두고 로그도 남기지 않는다', async () => {
    const { client, logs } = started();

    await elapse(INTERVAL * 3);
    expect(client.events).toEqual(['ping', 'ping', 'ping']);
    expect(logs).toEqual([]);
  });

  it('PING 응답을 기다리는 동안 점검이 여러 번 돌아도 PING은 하나만 보낸다', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    started(client, 1_000);

    // 1초에 PING, 2~5초 점검 4번 — 상한(6초) 전
    await elapse(5_000);
    expect(client.events).toEqual(['ping']);
  });

  it('상태가 바뀔 때만 남긴다 — 멈춤이 이어져도 warn 1줄, 다시 응답하면 info 1줄', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    client.connectResponds = false;
    const { logs, fields } = started(client);

    // 3초 PING → 8초 상한 → close·connect(13초 상한) — 다시 붙는 동안(9·12초) 점검은 connect를 겹쳐 보내지 않는다
    await elapse(12_900);
    expect(client.events).toEqual(['ping', 'close', 'connect']);
    // → 15초 connect → 20초 상한 → 21초 connect …
    await elapse(17_100);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    expect(client.events.filter((event) => event === 'connect').length).toBeGreaterThan(2);

    client.pingResponds = true;
    client.connectResponds = true;
    await elapse(INTERVAL * 2 + TIMEOUT);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
    expect(fields[1]).toEqual({ connection: 'rate-limit' });

    await elapse(INTERVAL * 3);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
  });

  it('끊긴 연결이면 먼저 다시 붙이고 같은 점검에서 PING까지 확인하며, 붙지 않아도 닫지 않은 채 다음 점검에서 다시 붙인다', async () => {
    const client = new FakeClient();
    client.connected = false;
    client.connectResponds = false;
    const { logs } = started(client);

    await elapse(INTERVAL);
    expect(client.events).toEqual(['connect']);
    await elapse(TIMEOUT);
    expect(client.events).toEqual(['connect']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);

    client.connectResponds = true;
    await elapse(INTERVAL);
    expect(client.events).toEqual(['connect', 'connect', 'ping']);
    expect(client.connected).toBe(true);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
  });

  it('멈춘 뒤에는 기다리던 PING이 상한을 넘겨도 닫거나 다시 붙지 않고, 로그도 점검도 없다', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    const { logs, heartbeat } = started(client);

    await elapse(INTERVAL);
    heartbeat.stop();
    await elapse(60_000);
    expect(client.events).toEqual(['ping']);
    expect(logs).toEqual([]);
  });

  it('멈춘 뒤에는 기다리던 PING이 늦게 답해도 다시 응답했다는 기록을 남기지 않는다', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    const { logs, heartbeat } = started(client);

    // 3초 PING → 8초 상한·close·connect → 9초 PING(답 없음)
    await elapse(9_000);
    expect(client.events).toEqual(['ping', 'close', 'connect', 'ping']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);

    heartbeat.stop();
    client.answerPendingPings();
    await settle();
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
  });
});

/** 멈춤을 남긴 뒤 끊긴 연결로 만든다 — 3초 connect → 8초 상한(warn), 9초 점검 직전 */
async function unresponsiveAndDisconnected(client: FakeClient) {
  client.connected = false;
  client.connectResponds = false;
  const result = started(client);
  await elapse(8_900);
  expect(client.events).toEqual(['connect']);
  expect(result.logs).toEqual(['warn:redis_connection_unresponsive']);
  return result;
}

describe('startHeartbeat 회복은 PING 답으로만 (T190)', () => {
  it('끊긴 연결이 다시 붙어도 PING 답을 받기 전에는 회복을 남기지 않고, 답을 받으면 남긴다', async () => {
    const client = new FakeClient();
    const { logs, fields } = await unresponsiveAndDisconnected(client);
    client.connectResponds = true;
    client.pingResponds = false;

    await elapse(100);
    expect(client.events).toEqual(['connect', 'connect', 'ping']);
    expect(client.connected).toBe(true);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);

    client.answerPendingPings();
    await settle();
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
    expect(fields[1]).toEqual({ connection: 'rate-limit' });
  });

  it('끊긴 연결이 다시 붙었는데 PING이 오류로 답하면(BUSY) 회복을 남기지 않고 닫고 다시 붙으며, PING에 답하면 그때 남긴다', async () => {
    const client = new FakeClient();
    const { logs } = await unresponsiveAndDisconnected(client);
    client.connectResponds = true;
    client.pingError = new Error('BUSY Redis is busy running a script');

    await elapse(100);
    expect(client.events).toEqual(['connect', 'connect', 'ping', 'close', 'connect']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    await elapse(INTERVAL);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);

    client.pingError = null;
    await elapse(INTERVAL);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
  });

  it('PING을 기다리는 사이 연결이 끊긴 채 상한이 지나도 닫고 다시 붙는다 — 바꾸지 않는 쪽(구독 연결 BUSY 경로)', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    const { logs, fields } = started(client);

    await elapse(INTERVAL + 100);
    expect(client.events).toEqual(['ping']);
    // Bun은 구독 모드에서 오류 응답을 받으면 연결을 닫고, 기다리던 PING은 답 없이 남는다
    client.connected = false;
    await elapse(TIMEOUT - 200);
    expect(client.events).toEqual(['ping']);
    await elapse(100);
    expect(client.events).toEqual(['ping', 'close', 'connect']);
    expect(client.connected).toBe(true);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    expect(fields).toEqual([{ connection: 'rate-limit', message: 'redis ping timeout (5000ms)' }]);
  });

  it('연결된 채 PING이 오류로 답하면(BUSY) 닫고 다시 붙으며 그 오류를 멈춤으로 남긴다 — 바꾸지 않는 쪽', async () => {
    const client = new FakeClient();
    client.pingError = new Error('BUSY Redis is busy running a script');
    const { logs, fields } = started(client);

    await elapse(INTERVAL);
    expect(client.events).toEqual(['ping', 'close', 'connect']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    expect(fields).toEqual([{ connection: 'rate-limit', message: 'BUSY Redis is busy running a script' }]);
  });

  it('응답하던 연결이 끊긴 뒤 다시 붙었는데 PING이 오류로 답하면 그 오류를 멈춤으로 한 줄 남기고 닫고 다시 붙는다', async () => {
    const client = new FakeClient();
    const { logs, fields } = started(client);
    await elapse(INTERVAL * 2);
    expect(client.events).toEqual(['ping', 'ping']);

    client.connected = false;
    client.pingError = new Error('BUSY Redis is busy running a script');
    await elapse(INTERVAL);
    expect(client.events.slice(2)).toEqual(['connect', 'ping', 'close', 'connect']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    expect(fields).toEqual([{ connection: 'rate-limit', message: 'BUSY Redis is busy running a script' }]);
  });

  it('끊긴 연결이 다시 붙었는데 PING이 답하지 않으면 상한까지 기다린 뒤 닫고 다시 붙고, 그동안 회복을 남기지 않는다', async () => {
    const client = new FakeClient();
    const { logs } = await unresponsiveAndDisconnected(client);
    client.connectResponds = true;
    client.pingResponds = false;

    // 9초 connect·PING → 14초 PING 상한
    await elapse(100 + TIMEOUT - 1);
    expect(client.events).toEqual(['connect', 'connect', 'ping']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    await elapse(1);
    expect(client.events).toEqual(['connect', 'connect', 'ping', 'close', 'connect']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
  });

  it('connect와 PING을 차례로 기다리는 동안에는 점검이 돌아도 새로 보내지 않고, 둘 다 끝난 뒤의 점검은 새로 보낸다', async () => {
    const client = new FakeClient();
    client.connected = false;
    client.connectResponds = false;
    client.pingResponds = false;
    started(client, 1_000);

    // 1초 connect(무응답) → 5.9초 붙음 → 같은 점검의 PING(무응답, 10.9초 상한) — 2~10초 점검은 모두 기다리는 중
    await elapse(5_900);
    expect(client.events).toEqual(['connect']);
    client.allowConnect();
    await elapse(4_900);
    expect(client.events).toEqual(['connect', 'ping']);

    // 10.9초 PING 상한 → 닫고 다시 붙음 → 11초 점검은 새 PING
    await elapse(200);
    expect(client.events).toEqual(['connect', 'ping', 'close', 'connect', 'ping']);
  });

  it('connect를 기다리는 사이 멈추면 그 connect가 붙어도 PING을 보내지 않고 로그도 남기지 않는다', async () => {
    const client = new FakeClient();
    client.connected = false;
    client.connectResponds = false;
    const { logs, heartbeat } = started(client);

    await elapse(INTERVAL);
    expect(client.events).toEqual(['connect']);
    heartbeat.stop();
    client.allowConnect();
    await settle();
    await elapse(60_000);
    expect(client.events).toEqual(['connect']);
    expect(logs).toEqual([]);
  });

  it('다시 붙은 뒤 PING을 기다리는 사이 멈추면 그 PING이 늦게 답해도 회복을 남기지 않는다', async () => {
    const client = new FakeClient();
    const { logs, heartbeat } = await unresponsiveAndDisconnected(client);
    client.connectResponds = true;
    client.pingResponds = false;

    await elapse(100);
    expect(client.events).toEqual(['connect', 'connect', 'ping']);
    heartbeat.stop();
    client.answerPendingPings();
    await settle();
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
  });
});
