import { describe, expect, it } from 'bun:test';
import { createShutdown, type ShutdownConfig, type ShutdownDeps } from '#bff/platform/shutdown';

const DRAIN_MS = 5_000;
const TIMEOUT_MS = 30_000;
const SPREAD_MS = 15_000;
const SSE_OPEN = 3;

function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type Gate = 'drain' | 'timeout' | 'sse' | 'gracefulStop' | 'forcedStop' | 'broker' | 'db';

interface SetupOptions {
  drainDelayMs?: number;
  open?: Gate[];
  failing?: 'broker' | 'db';
  throwing?: 'sse' | 'job' | 'redis';
}

function setup({
  drainDelayMs = DRAIN_MS,
  open = ['drain', 'sse', 'gracefulStop', 'forcedStop', 'broker', 'db'],
  failing,
  throwing,
}: SetupOptions = {}) {
  const events: string[] = [];
  const logs: Array<{ message: string; fields?: Record<string, unknown> }> = [];
  const waiters: Array<{ event: string; resolve: () => void }> = [];
  const gates = {
    drain: deferred(),
    timeout: deferred(),
    sse: deferred(),
    gracefulStop: deferred(),
    forcedStop: deferred(),
    broker: deferred(),
    db: deferred(),
  };
  for (const gate of open) gates[gate].resolve();

  const record = (event: string) => {
    events.push(event);
    for (const waiter of waiters.filter((w) => w.event === event)) waiter.resolve();
  };
  const reached = (event: string) =>
    events.includes(event) ? Promise.resolve() : new Promise<void>((resolve) => waiters.push({ event, resolve }));
  const close = (name: 'broker' | 'db') => () => {
    record(`close:${name}`);
    return failing === name ? Promise.reject(new Error(`${name} close failed`)) : gates[name].promise;
  };
  const log = (message: string, fields?: Record<string, unknown>) => {
    logs.push({ message, fields });
    record(`log:${message}`);
  };

  const config: ShutdownConfig = {
    shutdownDrainDelayMs: drainDelayMs,
    shutdownSseSpreadMs: SPREAD_MS,
    shutdownTimeoutMs: TIMEOUT_MS,
  };
  const deps: ShutdownDeps = {
    logger: { info: log, warn: log, error: log },
    readiness: { markDraining: () => record('markDraining') },
    server: {
      stop: (closeActiveConnections) => {
        record(`server.stop:${closeActiveConnections}`);
        return closeActiveConnections ? gates.forcedStop.promise : gates.gracefulStop.promise;
      },
    },
    sseConnections: {
      closeAll: async ({ spreadMs }) => {
        record(`sse.closeAll:${spreadMs}`);
        if (throwing === 'sse') throw new Error('sse close failed');
        await gates.sse.promise;
        return SSE_OPEN;
      },
    },
    stopJobs: [
      () => {
        record('job:tombstone');
        if (throwing === 'job') throw new Error('job stop failed');
      },
      () => record('job:refresh'),
    ],
    closeConnections: [close('broker'), close('db')],
    closeRedis: () => {
      record('redis.closeAll');
      if (throwing === 'redis') throw new Error('redis close failed');
    },
    sleep: (ms) => {
      record(`sleep:${ms}`);
      return ms === TIMEOUT_MS ? gates.timeout.promise : gates.drain.promise;
    },
    exit: (code) => record(`exit:${code}`),
  };
  return { shutdown: createShutdown(config, deps), events, logs, gates, reached };
}

describe('createShutdown', () => {
  it('드레인 → 서버 정지 → SSE → 작업 정지 → 연결 닫기 → Redis 순서로 닫고 0으로 끝낸다', async () => {
    const { shutdown, events, logs } = setup();
    await shutdown('SIGTERM');
    expect(events).toEqual([
      'log:shutdown_started',
      'markDraining',
      `sleep:${DRAIN_MS}`,
      'server.stop:false',
      `sse.closeAll:${SPREAD_MS}`,
      `sleep:${TIMEOUT_MS}`,
      'job:tombstone',
      'job:refresh',
      'close:broker',
      'close:db',
      'redis.closeAll',
      'log:shutdown_completed',
      'exit:0',
    ]);
    expect(logs).toEqual([
      { message: 'shutdown_started', fields: { signal: 'SIGTERM', drainDelayMs: DRAIN_MS } },
      { message: 'shutdown_completed', fields: { signal: 'SIGTERM', sseClosed: SSE_OPEN, forced: false } },
    ]);
  });

  it('드레인 지연이 끝나기 전에는 서버를 멈추지 않는다', async () => {
    const { shutdown, events, gates, reached } = setup({ open: ['sse', 'gracefulStop', 'broker', 'db'] });
    const done = shutdown('SIGTERM');
    await reached(`sleep:${DRAIN_MS}`);
    expect(events).not.toContain('server.stop:false');
    gates.drain.resolve();
    await done;
    expect(events).toContain('server.stop:false');
  });

  it('드레인 지연이 0이면 기다리지 않는다', async () => {
    const { shutdown, events } = setup({ drainDelayMs: 0 });
    await shutdown('SIGTERM');
    expect(events).not.toContain('sleep:0');
    expect(events.slice(0, 3)).toEqual(['log:shutdown_started', 'markDraining', 'server.stop:false']);
  });

  it('Redis 연결은 브로커·DB 닫기가 모두 끝난 뒤에 닫는다', async () => {
    const { shutdown, events, gates, reached } = setup({ open: ['drain', 'sse', 'gracefulStop', 'broker'] });
    const done = shutdown('SIGTERM');
    await reached('close:db');
    expect(events).toContain('close:broker');
    expect(events).not.toContain('redis.closeAll');
    gates.db.resolve();
    await done;
    expect(events.slice(-3)).toEqual(['redis.closeAll', 'log:shutdown_completed', 'exit:0']);
  });

  for (const failing of ['broker', 'db'] as const) {
    it(`${failing} 닫기가 실패해도 나머지를 닫고 0으로 끝낸다`, async () => {
      const { shutdown, events } = setup({ failing });
      await shutdown('SIGTERM');
      expect(events.slice(-5)).toEqual(['close:broker', 'close:db', 'redis.closeAll', 'log:shutdown_completed', 'exit:0']);
    });
  }

  it('처리 중인 요청이 시간 안에 끝나지 않으면 남은 연결을 강제로 닫는다', async () => {
    const { shutdown, events, logs, gates, reached } = setup({ open: ['drain', 'sse', 'forcedStop', 'broker', 'db'] });
    const done = shutdown('SIGTERM');
    await reached(`sleep:${TIMEOUT_MS}`);
    await Bun.sleep(0);
    expect(events).not.toContain('job:tombstone');
    gates.timeout.resolve();
    await done;
    expect(events.slice(4, 8)).toEqual([`sse.closeAll:${SPREAD_MS}`, `sleep:${TIMEOUT_MS}`, 'server.stop:true', 'job:tombstone']);
    expect(logs.at(-1)).toEqual({
      message: 'shutdown_completed',
      fields: { signal: 'SIGTERM', sseClosed: SSE_OPEN, forced: true },
    });
  });

  it('SSE를 다 닫기 전에는 신호를 나르는 브로커를 닫지 않는다 (T347)', async () => {
    const { shutdown, events, gates, reached } = setup({ open: ['drain', 'gracefulStop', 'forcedStop', 'broker', 'db'] });
    const done = shutdown('SIGTERM');
    await reached(`sleep:${TIMEOUT_MS}`);
    await Bun.sleep(0);
    expect(events).not.toContain('close:broker');
    gates.sse.resolve();
    await done;
    expect(events).toContain('close:broker');
    expect(events).not.toContain('server.stop:true');
  });

  it('강제로 닫은 뒤에도 SSE 닫기가 끝나야 브로커를 닫는다 (T347)', async () => {
    const { shutdown, events, gates, reached } = setup({ open: ['drain', 'timeout', 'forcedStop', 'broker', 'db'] });
    const done = shutdown('SIGTERM');
    await reached('server.stop:true');
    await Bun.sleep(0);
    expect(events).not.toContain('close:broker');
    gates.sse.resolve();
    await done;
    expect(events).toContain('close:broker');
  });

  it('강제로 닫기가 끝나기 전에는 작업을 멈추지 않는다', async () => {
    const { shutdown, events, gates, reached } = setup({ open: ['drain', 'sse', 'broker', 'db'] });
    const done = shutdown('SIGTERM');
    await reached(`sleep:${TIMEOUT_MS}`);
    gates.timeout.resolve();
    await reached('server.stop:true');
    expect(events).not.toContain('job:tombstone');
    gates.forcedStop.resolve();
    await done;
    expect(events).toContain('job:tombstone');
  });

  it('브로커와 DB는 함께 닫기 시작한다', async () => {
    const { shutdown, events, gates, reached } = setup({ open: ['drain', 'sse', 'gracefulStop', 'forcedStop'] });
    const done = shutdown('SIGTERM');
    await reached('close:db');
    expect(events).toContain('close:broker');
    gates.broker.resolve();
    gates.db.resolve();
    await done;
  });

  it('처리 중인 요청이 시간 안에 끝나면 강제로 닫지 않는다', async () => {
    const { shutdown, events } = setup();
    await shutdown('SIGTERM');
    expect(events).not.toContain('server.stop:true');
  });

  it('신호가 두 번 와도 종료 절차는 첫 신호로 한 번만 돈다', async () => {
    const { shutdown, events, logs } = setup();
    await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);
    await shutdown('SIGINT');
    expect(events.filter((event) => event === 'exit:0')).toHaveLength(1);
    expect(events.filter((event) => event === 'markDraining')).toHaveLength(1);
    expect(events.filter((event) => event === 'server.stop:false')).toHaveLength(1);
    expect(logs.map((line) => line.fields?.signal)).toEqual(['SIGTERM', 'SIGTERM']);
  });

  const throwingSteps = [
    ['sse', `sleep:${TIMEOUT_MS}`],
    ['job', 'job:tombstone'],
    ['redis', 'redis.closeAll'],
  ] as const;
  for (const [throwing, step] of throwingSteps) {
    it(`단계(${throwing})가 던지면 뒤 단계를 건너뛰고 거절한다 (지금 동작)`, async () => {
      const { shutdown, events } = setup({ throwing });
      const error = await shutdown('SIGTERM').then(
        () => null,
        (reason: unknown) => reason,
      );
      expect(error).toBeInstanceOf(Error);
      expect(events.at(-1)).toBe(step);
    });
  }
});
