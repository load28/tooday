import { RedisClient } from 'bun';

/** Bun RedisClient maxRetries 상한(u32) — 사실상 무제한 재연결. */
export const UNLIMITED_REDIS_RETRIES = 4_294_967_295;
export const DEFAULT_REDIS_COMMAND_TIMEOUT_MS = 1_000;

/**
 * T065: 애플리케이션 Redis 연결을 한 곳에서 만든다.
 * - 재연결을 무제한으로 둔다. 기본값(10회)은 ElastiCache 장애 조치처럼 긴 장애 뒤 연결을 영영 포기해,
 *   Redis가 돌아와도 그 Pod는 인증이 계속 깨진다(/health는 ok라 재시작도 안 된다).
 * - 명령마다 응답 상한을 건다. 재연결 중에는 명령이 대기열에 쌓여 요청이 로드밸런서 타임아웃까지 매달린다.
 *   상한을 넘기면 던져서 호출부의 장애 처리(대체 경로·오류 응답)로 넘어가게 한다.
 */
export function createRedisClient(url: string, { commandTimeoutMs = DEFAULT_REDIS_COMMAND_TIMEOUT_MS } = {}): RedisClient {
  return withCommandTimeout(new RedisClient(url, { maxRetries: UNLIMITED_REDIS_RETRIES }), commandTimeoutMs);
}

/** 연결 수명 메서드는 감싸지 않는다(구독은 오래 기다리는 것이 정상이다). */
const UNTIMED = new Set<PropertyKey>(['connect', 'close', 'subscribe', 'unsubscribe']);

export class RedisCommandTimeoutError extends Error {
  constructor(command: string, timeoutMs: number) {
    super(`redis ${command} timed out after ${timeoutMs}ms`);
    this.name = 'RedisCommandTimeoutError';
  }
}

/** Promise를 돌려주는 모든 명령에 응답 상한을 건다. 타입은 그대로 RedisClient다. */
export function withCommandTimeout<T extends object>(client: T, timeoutMs: number): T {
  return new Proxy(client, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function' || UNTIMED.has(prop)) return value;
      return (...args: unknown[]) => {
        const result: unknown = value.apply(target, args);
        if (!(result instanceof Promise)) return result;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new RedisCommandTimeoutError(String(prop), timeoutMs)), timeoutMs);
        });
        return Promise.race([result, timeout]).finally(() => clearTimeout(timer));
      };
    },
  });
}
