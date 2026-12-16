import { afterEach, describe, expect, it, jest } from 'bun:test';
import type { RedisClient } from 'bun';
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
 * Bun RedisClient처럼 닫으면 대기 중인 PING과 진행 중인 연결 시도를 `Connection closed`로 거절하고 connected가 false가 된다.
 * 붙을 때는 Bun처럼 connect가 이행하기 전에 onconnect를 부른다(57회차 실측).
 */
class FakeClient implements HeartbeatClient {
  connected = true;
  onconnect: ((this: RedisClient) => void) | null = null;
  pingResponds = true;
  /** PING이 이 오류로 바로 답한다(예: BUSY) */
  pingError: Error | null = null;
  connectResponds = true;
  readonly events: string[] = [];
  private readonly pendingPings = new Set<{ resolve: (value: 'PONG') => void; reject: (error: Error) => void }>();
  private readonly pendingConnects = new Set<{ resolve: () => void; reject: (error: Error) => void }>();
  ping(): Promise<'PONG'> {
    this.events.push('ping');
    if (this.pingError) return Promise.reject(this.pingError);
    if (this.pingResponds) return Promise.resolve('PONG');
    return new Promise((resolve, reject) => this.pendingPings.add({ resolve, reject }));
  }
  connect(): Promise<void> {
    this.events.push('connect');
    if (!this.connectResponds) return new Promise((resolve, reject) => this.pendingConnects.add({ resolve, reject }));
    this.attach();
    return Promise.resolve();
  }
  /** 멈춰 있던 연결 시도가 붙는다 — 그 시도를 기다리던 호출이 이행하고, 다음 시도부터는 바로 붙는다 */
  allowConnect(): void {
    this.connectResponds = true;
    this.attach();
    for (const { resolve } of this.pendingConnects) resolve();
    this.pendingConnects.clear();
  }
  /** heartbeat 밖에서 새 연결이 붙는다(Bun 자동 재연결, 다른 쪽의 connect) */
  connectedByOther(): void {
    this.attach();
  }
  /** 서버 쪽에서 연결이 끊긴다. pings가 reject면 기다리던 PING을 바로 거절한다(명령 연결), hang이면 답 없이 남는다(구독 모드 BUSY) */
  dropByServer(pings: 'reject' | 'hang'): void {
    this.connected = false;
    if (pings === 'reject') this.rejectPendingPings();
  }
  close(): void {
    this.events.push('close');
    this.connected = false;
    this.rejectPendingPings();
    for (const { reject } of this.pendingConnects) reject(new Error('Connection closed'));
    this.pendingConnects.clear();
  }
  /** 기다리던 PING에 늦게 답한다 */
  answerPendingPings(): void {
    for (const { resolve } of this.pendingPings) resolve('PONG');
    this.pendingPings.clear();
  }
  private attach(): void {
    this.connected = true;
    this.onconnect?.call(this as unknown as RedisClient);
  }
  private rejectPendingPings(): void {
    for (const { reject } of this.pendingPings) reject(new Error('Connection closed'));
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

function started(client = new FakeClient(), intervalMs = INTERVAL, onConnect?: () => void) {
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
  const heartbeat = startHeartbeat(client, { name: 'rate-limit', logger, intervalMs, timeoutMs: TIMEOUT, onConnect });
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

describe('startHeartbeat PING 상한은 그 PING을 보낸 연결에만 (T192)', () => {
  it('PING을 기다리는 사이 연결이 끊긴 채 상한이 지나면 멈춤만 남기고 닫지 않으며, 다음 점검이 다시 붙여 PING까지 확인한다(구독 모드 BUSY)', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    const { logs, fields } = started(client);

    await elapse(INTERVAL + 100);
    expect(client.events).toEqual(['ping']);
    // Bun은 구독 모드에서 오류 응답을 받으면 연결을 닫고, 기다리던 PING은 답 없이 남는다(자동 재연결 없음)
    client.dropByServer('hang');
    await elapse(TIMEOUT - 200);
    expect(client.events).toEqual(['ping']);
    await elapse(100);
    expect(client.events).toEqual(['ping']);
    expect(client.connected).toBe(false);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    expect(fields).toEqual([{ connection: 'rate-limit', message: 'redis ping timeout (5000ms)' }]);

    // 9초 점검: 끊긴 연결로 보고 다시 붙인 뒤 같은 점검에서 PING — 답하면 회복
    client.pingResponds = true;
    await elapse(1_000);
    expect(client.events).toEqual(['ping', 'connect', 'ping']);
    expect(client.connected).toBe(true);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
  });

  it('PING을 기다리는 사이 다른 쪽이 새 연결을 붙였으면 상한이 지나도 그 새 연결을 닫지 않고, 다음 점검이 새 연결에 PING을 보낸다', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    const { logs } = started(client);

    await elapse(INTERVAL);
    expect(client.events).toEqual(['ping']);
    // 4초: 연결이 끊기고(구독 모드 BUSY) 다른 쪽이 다시 붙인다 — 예전 PING은 답 없이 남는다
    await elapse(1_000);
    client.dropByServer('hang');
    client.pingResponds = true;
    client.connectedByOther();
    await elapse(TIMEOUT - 1_000);
    expect(client.events).toEqual(['ping']);
    expect(client.connected).toBe(true);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);

    await elapse(1_000);
    expect(client.events).toEqual(['ping', 'ping']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
  });

  it('PING을 기다리는 사이 끊기고 다른 쪽의 연결 시도가 진행 중이면 상한이 지나도 닫지 않아 그 시도가 그대로 붙는다', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    const { logs } = started(client);

    await elapse(INTERVAL);
    // 4초: 끊기고 다른 쪽이 connect를 시작한다(아직 붙지 않음)
    await elapse(1_000);
    client.dropByServer('hang');
    client.connectResponds = false;
    let otherConnect = 'pending';
    client.connect().then(
      () => {
        otherConnect = 'resolved';
      },
      (error: Error) => {
        otherConnect = `rejected: ${error.message}`;
      },
    );
    await elapse(TIMEOUT - 1_000);
    expect(client.events).toEqual(['ping', 'connect']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);

    // 8.5초: 다른 쪽의 시도가 붙는다
    await elapse(500);
    client.pingResponds = true;
    client.allowConnect();
    await settle();
    expect(otherConnect).toBe('resolved');
    await elapse(500);
    expect(client.events).toEqual(['ping', 'connect', 'ping']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
  });

  it('PING을 기다리는 사이 서버가 연결을 끊어 PING이 바로 거절되면 멈춤만 남기고 닫지 않는다 — 자동 재연결에 맡긴다(명령 연결)', async () => {
    const client = new FakeClient();
    client.pingResponds = false;
    const { logs, fields } = started(client);

    await elapse(INTERVAL + 100);
    // Bun은 서버 쪽 끊김에 기다리던 PING을 바로 거절하고 그 순간 connected는 false다(57회차 실측)
    client.dropByServer('reject');
    await settle();
    expect(client.events).toEqual(['ping']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive']);
    expect(fields).toEqual([{ connection: 'rate-limit', message: 'Connection closed' }]);

    // 자동 재연결이 붙으면 다음 점검의 PING 답으로 회복
    client.pingResponds = true;
    client.connectedByOther();
    await elapse(INTERVAL);
    expect(client.events).toEqual(['ping', 'ping']);
    expect(logs).toEqual(['warn:redis_connection_unresponsive', 'info:redis_connection_recovered']);
  });

  it('붙을 때마다 onConnect를 부른다 — 점검의 connect, 상한 뒤 다시 붙기, 다른 쪽이 붙인 연결 모두', async () => {
    const client = new FakeClient();
    client.connected = false;
    let connects = 0;
    started(client, INTERVAL, () => {
      connects += 1;
    });

    // 3초 점검의 connect
    await elapse(INTERVAL);
    expect(client.events).toEqual(['connect', 'ping']);
    expect(connects).toBe(1);

    // 6초 PING 무응답 → 11초 상한·닫고 다시 붙기
    client.pingResponds = false;
    await elapse(INTERVAL + TIMEOUT);
    expect(client.events).toEqual(['connect', 'ping', 'ping', 'close', 'connect']);
    expect(connects).toBe(2);

    client.connectedByOther();
    expect(connects).toBe(3);
  });

  it('멈추면 onconnect를 비워, 그 뒤 붙어도 onConnect를 부르지 않는다', async () => {
    const client = new FakeClient();
    let connects = 0;
    const { heartbeat } = started(client, INTERVAL, () => {
      connects += 1;
    });
    expect(client.onconnect).not.toBeNull();

    heartbeat.stop();
    expect(client.onconnect).toBeNull();
    client.connectedByOther();
    expect(connects).toBe(0);
  });
});
