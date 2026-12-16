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
  connectResponds = true;
  readonly events: string[] = [];
  private readonly pendingPings = new Set<{ resolve: (value: 'PONG') => void; reject: (error: Error) => void }>();
  ping(): Promise<'PONG'> {
    this.events.push('ping');
    if (this.pingResponds) return Promise.resolve('PONG');
    return new Promise((resolve, reject) => this.pendingPings.add({ resolve, reject }));
  }
  connect(): Promise<void> {
    this.events.push('connect');
    if (!this.connectResponds) return new Promise(() => {});
    this.connected = true;
    return Promise.resolve();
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

  it('끊긴 연결이면 PING 대신 다시 붙이고, 붙지 않아도 닫지 않은 채 다음 점검에서 다시 붙인다', async () => {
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
    expect(client.events).toEqual(['connect', 'connect']);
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
