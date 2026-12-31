import {
  isEntityId,
  SYNC_ACCOUNT_CHANGED_EVENT,
  SYNC_CHANGE_EVENT,
  SYNC_CONNECTION_PARAM,
  SYNC_EVENTS_PATH,
  SYNC_PING_EVENT,
  SYNC_PING_INTERVAL_MS,
} from '@tooday/shared';
import type { Context } from 'hono';
import { type SSEStreamingApi, streamSSE } from 'hono/streaming';
import type { AuthedEnv } from '#bff/modules/auth/middleware';
import { isMeantForAnotherAccount } from '#bff/modules/auth/token';
import { getClientIp } from '#bff/platform/client-ip';
import type { BffConfig } from '#bff/platform/config';
import type { ConnectionLimiter } from '#bff/platform/connection-limiter';
import { createThrottledWarn } from '#bff/platform/log-throttle';
import type { Logger } from '#bff/platform/logging';
import { errorMessage } from '#bff/platform/logging';
import { logSecurityEvent, requestIdOf } from '#bff/platform/security-events';
import { type SseSeat, takeSseSeat } from '#bff/platform/sse-seat';
import type { SseSlotStore } from '#bff/platform/sse-slots';
import type { SeatTakeoverBus, SyncBroker } from '#bff/platform/sync-broker';

/** SSE 동시 연결 상한 초과 시 재접속 대기(ms) — 기존 연결이 끊기길 기다리라는 힌트 */
export const SSE_LIMIT_RETRY_MS = 30_000;
const SSE_POLL_MIN_MS = 30_000;
const SSE_POLL_SPREAD_MS = 25_000;
const SSE_UNVERIFIED_RETRY_MIN_MS = 5_000;
const SSE_UNVERIFIED_RETRY_SPREAD_MS = 20_000;
const SSE_RECONNECT_MIN_MS = 1000;
const SSE_RECONNECT_SPREAD_MS = 4000;
const SSE_LIFETIME_JITTER_RATIO = 0.1;

function reconnectAfter(c: Context, waitMs: number): Response {
  return streamSSE(c, async (stream) => {
    await stream.write(`retry: ${waitMs}\n\n`);
  });
}

export function reconnectLater(c: Context): Response {
  return reconnectAfter(c, SSE_UNVERIFIED_RETRY_MIN_MS + Math.floor(Math.random() * SSE_UNVERIFIED_RETRY_SPREAD_MS));
}

function signalOnceAndReconnect(c: Context): Response {
  const retry = SSE_POLL_MIN_MS + Math.floor(Math.random() * SSE_POLL_SPREAD_MS);
  return streamSSE(c, (stream) => stream.writeSSE({ event: SYNC_CHANGE_EVENT, data: '', retry }));
}

function connectionIdOf(c: Context): string {
  const stated = c.req.query(SYNC_CONNECTION_PARAM);
  return stated !== undefined && isEntityId(stated) ? stated : crypto.randomUUID();
}

function hasBodyReader({ req }: Context): boolean {
  return req.method !== 'HEAD' && !req.raw.signal.aborted;
}

export interface SyncEventsDeps {
  config: BffConfig;
  sync: SyncBroker;
  connections: ConnectionLimiter;
  slots: SseSlotStore | null;
  takeovers: SeatTakeoverBus;
  logger: Logger;
}

/**
 * 동기화 신호 채널 — "네 데이터 바뀜"만 흘린다. 클라이언트는 신호를 받으면
 * 자기 커서로 task.changes를 당긴다 (신호 유실·중복은 커서가 흡수).
 */
export function createSyncEventsHandler({ config, sync, connections, slots, takeovers, logger }: SyncEventsDeps) {
  const warnThrottled = createThrottledWarn<'sse_capacity_reached'>({ logger });
  takeovers.onSeatTaken(({ userId, leaseId }) => connections.close(userId, leaseId));
  return async (c: Context<AuthedEnv>): Promise<Response> => {
    const { userId, isSessionStillLive } = c.get('auth');
    if (isMeantForAnotherAccount({ c, userId })) {
      return streamSSE(c, (stream) => stream.writeSSE({ event: SYNC_ACCOUNT_CHANGED_EVENT, data: '' }));
    }
    if (!hasBodyReader(c)) return streamSSE(c, async () => {});
    const taken = await takeSseSeat({
      userId,
      connectionId: connectionIdOf(c),
      maxPerUser: config.sseMaxConnectionsPerUser,
      connections,
      slots,
      takeovers,
      logger,
    });
    if ('podIsFull' in taken) {
      warnThrottled('sse_capacity_reached', { maxConnections: config.sseMaxConnections });
      return signalOnceAndReconnect(c);
    }
    if ('fullScope' in taken) {
      logSecurityEvent(logger, 'rate_limited', {
        ip: getClientIp(c, config),
        requestId: requestIdOf(c),
        userId,
        rule: 'sseConnections',
        path: SYNC_EVENTS_PATH,
        scope: taken.fullScope,
      });
      return reconnectAfter(c, SSE_LIMIT_RETRY_MS);
    }
    const lifetimeMs = jitteredLifetimeMs(config.sseMaxLifetimeMs);
    return streamSSE(c, (stream) =>
      streamSignals({
        stream,
        seat: taken.seat,
        subscribe: (listener) => sync.subscribe(userId, listener),
        isSessionStillLive,
        lifetimeMs,
        logger,
      }),
    );
  };
}

/**
 * T051 v1.2: 연결 최대 수명(기본 15분 = 액세스 토큰 수명) 뒤 서버가 닫는다 — 액세스 토큰이 만료된
 * 스트림이 계속 열려 있지 않게(폐기된 세션은 핑마다 하는 세션 확인이 먼저 닫는다). 클라이언트는 재접속하며 인증을 다시 거친다(만료면 401 → refresh).
 */
function jitteredLifetimeMs(maxLifetimeMs: number): number {
  return maxLifetimeMs - Math.floor(Math.random() * maxLifetimeMs * SSE_LIFETIME_JITTER_RATIO);
}

interface SignalStream {
  stream: SSEStreamingApi;
  seat: SseSeat;
  subscribe: (listener: () => void) => () => void;
  isSessionStillLive: () => Promise<boolean>;
  lifetimeMs: number;
  logger: Logger;
}

async function streamSignals({ stream, seat, subscribe, isSessionStillLive, lifetimeMs, logger }: SignalStream): Promise<void> {
  seat.onClose(() => stream.abort());
  const lifetime = setTimeout(() => stream.abort(), lifetimeMs);
  let stopListening: (() => void) | null = null;
  // abort(클라이언트 끊김·최대 수명)·에러·정상 종료(세션 폐기) 어느 경로로 끝나도 부른다.
  const end = () => {
    clearTimeout(lifetime);
    stopListening?.();
    stopListening = null;
    seat.release();
  };
  stream.onAbort(end);
  try {
    stopListening = subscribe(() => {
      void stream.writeSSE({ event: SYNC_CHANGE_EVENT, data: '' });
    });
    // 접속(재접속) 직후 한 번 신호 — 끊겨 있던 사이 놓친 변경을 커서로 따라잡게 한다
    await stream.writeSSE({
      event: SYNC_CHANGE_EVENT,
      data: '',
      retry: SSE_RECONNECT_MIN_MS + Math.floor(Math.random() * SSE_RECONNECT_SPREAD_MS),
    });
    while (!stream.aborted) {
      await stream.sleep(SYNC_PING_INTERVAL_MS);
      if (stream.aborted) break;
      if (!(await isSessionStillLive())) break;
      await stream.writeSSE({ event: SYNC_PING_EVENT, data: '' }); // 프록시 idle timeout 방지
      seat.renew();
    }
  } catch (error) {
    // 내부 메시지를 스트림(클라이언트)으로 흘리지 않고 서버 로그에만 남긴다
    logger.error('sse_stream_error', { message: errorMessage(error) });
  } finally {
    end();
  }
}
