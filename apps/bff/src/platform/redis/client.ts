import { RedisClient } from 'bun';
import type { RedisConfig } from '#bff/platform/config/redis';
import type { Logger } from '#bff/platform/logging';
import { startHeartbeat } from '#bff/platform/redis/heartbeat';
import { withTimeout } from '#bff/platform/timeout';

/** Bun RedisClient maxRetries 상한(u32) — 사실상 무제한 재연결. */
export const UNLIMITED_REDIS_RETRIES = 4_294_967_295;
export const DEFAULT_REDIS_COMMAND_TIMEOUT_MS = 1_000;

/**
 * T065: 애플리케이션 Redis 연결을 한 곳에서 만든다.
 * - 재연결을 무제한으로 둔다. 기본값(10회)은 ElastiCache 장애 조치처럼 긴 장애 뒤 연결을 영영 포기해,
 *   Redis가 돌아와도 그 Pod는 인증이 계속 깨진다(/health는 ok라 재시작도 안 된다).
 * - 명령마다 응답 상한을 건다. 재연결 중에는 명령이 대기열에 쌓여 요청이 로드밸런서 타임아웃까지 매달린다.
 *   상한을 넘기면 던져서 호출부의 장애 처리(대체 경로·오류 응답)로 넘어가게 한다.
 * - 연결이 응답하지 않으면 PING 점검으로 알아차려 새로 붙는다(T184). 닫으면 점검도 멈춘다.
 * 구독 연결은 이 함수로 만들지 않는다 — RedisSubscription이 같은 점검(startHeartbeat)을 붙이고 다시 붙으면 구독을 다시 건다(T189).
 */
export function createRedisClient(
  url: string,
  {
    name,
    logger,
    commandTimeoutMs = DEFAULT_REDIS_COMMAND_TIMEOUT_MS,
  }: { name: string; logger: Pick<Logger, 'warn' | 'info'>; commandTimeoutMs?: number },
): RedisClient {
  const client = new RedisClient(url, { maxRetries: UNLIMITED_REDIS_RETRIES });
  const heartbeat = startHeartbeat(client, { name, logger });
  return withCommandTimeout(client, commandTimeoutMs, { onClose: heartbeat.stop });
}

/** 앱 시작점이 여는 Redis 명령 연결 묶음 — 연 쪽이 닫는다(T174, T179). */
export interface RedisConnections {
  /** 명령 연결을 하나 연다. 이름은 점검 로그에 남는다. REDIS_URL이 없으면 null — 받는 쪽이 인메모리로 대체한다. */
  open(name: string): RedisClient | null;
  /** 이 묶음으로 연 연결을 모두 닫는다. 무제한 재연결 연결은 닫지 않으면 Redis가 닿지 않을 때 프로세스를 붙잡는다. */
  closeAll(): void;
}

export function createRedisConnections(
  { redisUrl }: Pick<RedisConfig, 'redisUrl'>,
  { logger }: { logger: Pick<Logger, 'warn' | 'info'> },
): RedisConnections {
  const opened: RedisClient[] = [];
  return {
    open(name) {
      if (!redisUrl) return null;
      const client = createRedisClient(redisUrl, { name, logger });
      opened.push(client);
      return client;
    },
    closeAll() {
      for (const client of opened.splice(0)) client.close();
    },
  };
}

/** 연결 수명 메서드는 감싸지 않는다(구독은 오래 기다리는 것이 정상이다). */
const UNTIMED = new Set<PropertyKey>(['connect', 'close', 'subscribe', 'unsubscribe']);

export class RedisCommandTimeoutError extends Error {
  constructor(command: string, timeoutMs: number) {
    super(`redis ${command} timed out after ${timeoutMs}ms`);
    this.name = 'RedisCommandTimeoutError';
  }
}

/**
 * Promise를 돌려주는 모든 명령에 응답 상한을 건다. 타입은 그대로 RedisClient다.
 * onClose는 close가 원래 연결을 닫기 직전에 부른다(그 연결에 붙은 장치를 함께 멈추게, T184).
 */
export function withCommandTimeout<T extends object>(
  client: T,
  timeoutMs: number,
  { onClose }: { onClose?: () => void } = {},
): T {
  return new Proxy(client, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (prop === 'close' && onClose) {
        return (...args: unknown[]) => {
          onClose();
          return value.apply(target, args);
        };
      }
      if (UNTIMED.has(prop)) return value.bind(target);
      return (...args: unknown[]) => {
        const result: unknown = value.apply(target, args);
        if (!(result instanceof Promise)) return result;
        return withTimeout(result, timeoutMs, () => new RedisCommandTimeoutError(String(prop), timeoutMs));
      };
    },
  });
}
