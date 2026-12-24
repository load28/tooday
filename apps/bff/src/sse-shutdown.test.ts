import { describe, expect, it } from 'bun:test';
import { SYNC_EVENTS_PATH } from '@tooday/shared';
import { createAccessTokenService } from '#bff/modules/auth/access-token';
import { loadConfig } from '#bff/platform/config';
import { ConnectionLimiter } from '#bff/platform/connection-limiter';
import { createReadiness } from '#bff/platform/readiness';
import { createShutdown } from '#bff/platform/shutdown';
import { InMemorySyncBroker } from '#bff/platform/sync-broker';
import { recordingLogger, silentLogger } from '#bff/platform/testing';
import { memoryStores, testApp } from '#bff/testing';

const CONNECTIONS = 4;
const SPREAD_MS = 400;
const TIMEOUT_MS = 10_000;

async function waitUntil(done: () => boolean) {
  while (!done()) await Bun.sleep(1);
}

interface ServeSseOptions {
  connections: number;
  beforeRequest?: () => Promise<void>;
}

async function serveSse({ connections, beforeRequest = async () => {} }: ServeSseOptions) {
  const config = loadConfig({ NODE_ENV: 'test' });
  const stores = memoryStores(config);
  const sync = new InMemorySyncBroker({ logger: silentLogger });
  const sseConnections = new ConnectionLimiter(config.sseMaxConnectionsPerUser);
  const app = testApp({ config, ...stores, sync, sseConnections });
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      await beforeRequest();
      return app.fetch(request);
    },
  });

  const accessTokens = createAccessTokenService({ secret: config.jwtSecret, previousSecret: null, ttlMs: config.accessTtlMs });
  const { id } = await stores.users.create({ email: 'sse@tooday.app', password: 'pw-for-sse-test', name: 'S', requestId: null });
  const { sessionId } = await stores.refreshTokens.issue(id);
  const headers = { Authorization: `Bearer ${await accessTokens.sign({ userId: id, sessionId })}` };

  const openStream = () => fetch(new URL(SYNC_EVENTS_PATH, server.url), { headers });

  const signals = Array.from({ length: connections }, () => 0);
  const readSignals = async (index: number) => {
    const response = await openStream();
    const decoder = new TextDecoder();
    for await (const chunk of response.body ?? []) {
      signals[index] = (signals[index] ?? 0) + decoder.decode(chunk).split('event: change').length - 1;
    }
  };
  const ended = Promise.allSettled(signals.map((_, index) => readSignals(index)));
  await waitUntil(() => signals.every((count) => count === 1));

  const shutdown = async (onCloseStep: (step: number, timeOut: () => void) => Promise<void>) => {
    const { lines, logger } = recordingLogger();
    const exited = Promise.withResolvers<number>();
    const timeout = Promise.withResolvers<void>();
    let steps = 0;
    await createShutdown({
      logger,
      readiness: createReadiness([], { logger }),
      server,
      sseConnections,
      stopJobs: [],
      closeConnections: [],
      closeRedis: () => {},
      drainDelayMs: 0,
      sseCloseSpreadMs: SPREAD_MS,
      timeoutMs: TIMEOUT_MS,
      sleep: (ms) => {
        if (ms === TIMEOUT_MS) return timeout.promise;
        steps += 1;
        return onCloseStep(steps, timeout.resolve);
      },
      exit: exited.resolve,
    })('SIGTERM');
    return { exitCode: await exited.promise, steps, completed: lines.at(-1)?.fields };
  };
  return { openStream, openCount: () => sseConnections.count(id), notify: () => sync.notify(id), signals, ended, shutdown };
}

describe('종료할 때의 SSE (T347)', () => {
  it('하나씩 나눠 닫고, 아직 닫지 않은 SSE에는 신호가 계속 간다', async () => {
    const { openCount, notify, signals, ended, shutdown } = await serveSse({ connections: CONNECTIONS });
    const openAt: number[] = [];
    const received = () => signals.filter((count) => count === 2).length;

    const result = await shutdown(async (step) => {
      openAt.push(openCount());
      if (step !== 2) return;
      notify();
      await waitUntil(() => received() === openCount());
    });
    await ended;

    expect(openAt).toEqual([3, 2, 1]);
    expect([...signals].sort()).toEqual([1, 1, 2, 2]);
    expect(result).toEqual({ exitCode: 0, steps: 3, completed: { signal: 'SIGTERM', sseClosed: CONNECTIONS, forced: false } });
  });

  it('나눠 닫는 사이 종료 대기 상한이 지나면 남은 SSE를 끊고 더 기다리지 않는다', async () => {
    const { openCount, ended, shutdown } = await serveSse({ connections: CONNECTIONS });

    const result = await shutdown(async (_step, timeOut) => {
      timeOut();
      await waitUntil(() => openCount() === 0);
    });
    await ended;

    expect(result).toEqual({ exitCode: 0, steps: 1, completed: { signal: 'SIGTERM', sseClosed: 1, forced: true } });
  });

  it('나눠 닫기가 끝난 뒤에야 자리를 잡은 SSE는 200의 빈 스트림으로 바로 끝나 종료를 붙잡지 않는다', async () => {
    const arrived = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    const { openStream, openCount, shutdown } = await serveSse({
      connections: 0,
      beforeRequest: () => {
        arrived.resolve();
        return held.promise;
      },
    });
    const late = openStream();
    await arrived.promise;

    const finishing = shutdown(async () => {});
    held.resolve();

    const response = await late;
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(await response.text()).toBe('');
    expect(await finishing).toEqual({ exitCode: 0, steps: 0, completed: { signal: 'SIGTERM', sseClosed: 0, forced: false } });
    expect(openCount()).toBe(0);
  });
});
