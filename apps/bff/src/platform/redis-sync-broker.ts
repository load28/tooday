import { RedisClient } from 'bun';
import * as v from 'valibot';
import type { Logger } from '#bff/platform/logging';
import { createRedisClient } from '#bff/platform/redis/client';
import {
  InMemorySyncBroker,
  type SessionRevocationBus,
  type SessionsRevokedListener,
  type SyncBroker,
  type SyncListener,
} from '#bff/platform/sync-broker';
import { withTimeout } from '#bff/platform/timeout';

/** 모든 인스턴스가 공유하는 단일 pub/sub 채널 (T052 A — `sync:{userId}` 채널 대신 payload에 userId) */
export const SYNC_CHANNEL = 'sync';

/**
 * 구독 상태 점검 주기 — 재연결 뒤 구독이 빠졌거나 처음 구독이 실패했으면 다시 걸고,
 * 구독이 걸려 있으면 PING으로 연결이 실제로 응답하는지 확인한다(T183)
 */
export const DEFAULT_RESUBSCRIBE_CHECK_INTERVAL_MS = 5_000;
export const DEFAULT_RESUBSCRIBE_SIGNAL_SPREAD_MS = 5_000;
/** 구독 연결의 응답 대기 상한(연결·SUBSCRIBE·UNSUBSCRIBE·PING) — 끊긴 연결에서 무한 대기하지 않게 */
const SUBSCRIBER_RESPONSE_TIMEOUT_MS = 5_000;
const responseTimeoutError = (command: string) => () =>
  new Error(`redis ${command} timeout (${SUBSCRIBER_RESPONSE_TIMEOUT_MS}ms)`);
/** 발행·구독 오류 경고는 1분에 한 번만(장애 시 로그 폭주 방지) */
const ERROR_LOG_INTERVAL_MS = 60_000;
/** userId(UUID)·instanceId를 담는 작은 JSON — 이보다 크면 우리 메시지가 아니다 */
const MAX_MESSAGE_LENGTH = 512;
/** Bun RedisClient maxRetries 상한(u32) */
const MAX_SUBSCRIBER_RETRIES = 4_294_967_295;

const syncIdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(64));

const syncMessageSchema = v.object({
  v: v.literal(1),
  type: v.picklist(['change', 'revoked']),
  userId: syncIdSchema,
  /** 발행한 인스턴스 — 자기 메시지는 이미 로컬로 전달했으므로 무시한다 */
  origin: syncIdSchema,
});

type SyncMessage = v.InferOutput<typeof syncMessageSchema>;
type SyncMessageType = SyncMessage['type'];

/** 구독 전용 연결이 쓰는 RedisClient 표면 — 테스트 더블을 쉽게 만들 수 있게 좁힌다 */
export type SyncSubscriberClient = Pick<
  RedisClient,
  'subscribe' | 'unsubscribe' | 'ping' | 'connect' | 'connected' | 'close' | 'onconnect'
>;

export interface RedisSyncBrokerDeps {
  /** 일반 명령 연결(PUBLISH). 캐시 등 다른 용도와 공유해도 된다. */
  publisher: Pick<RedisClient, 'publish'>;
  /** 구독 전용 연결 — 구독 상태의 연결은 다른 명령을 못 쓰므로 반드시 별도 클라이언트 */
  subscriber: SyncSubscriberClient;
  logger: Pick<Logger, 'warn' | 'info'>;
  channel?: string;
  instanceId?: string;
  resubscribeCheckIntervalMs?: number;
  resubscribeSignalSpreadMs?: number;
}

/**
 * Redis pub/sub 동기화 브로커 (T052 A) — 다중 인스턴스에서 "이 사용자 데이터 바뀜" 신호와
 * 세션 폐기 알림을 모든 인스턴스에 전달한다.
 *
 * - 로컬 구독자에게는 발행 즉시 동기로 전달하고, 다른 인스턴스에는 PUBLISH로 알린다
 *   (Redis 장애 중에도 같은 인스턴스의 신호·폐기는 끊기지 않는다).
 * - 인스턴스당 구독 연결 1개를 모든 사용자가 공유한다(사용자 수만큼 SUBSCRIBE하지 않는다).
 * - 구독 연결이 끊겼다 다시 붙으면 SUBSCRIBE를 다시 걸고, 모든 로컬 구독자에게 신호를 1회 보낸다.
 *   끊긴 사이 놓친 변경은 클라이언트가 자기 커서로 따라잡는다(신호 유실·중복은 커서가 흡수).
 * - 연결이 열려 있다고 보이지만 응답하지 않으면(반쯤 열린 연결) 점검 주기의 PING이 상한 안에 오지 않는다.
 *   그 연결을 닫고 새로 붙어 구독을 다시 건다(T183). 구독 연결은 보내는 것이 없어 OS가 끊김을 알 길이 없다.
 * - 끊긴 사이 놓친 폐기 알림은 되살릴 수 없다 — 그 연결은 SSE가 핑마다 하는 세션 확인이 닫는다.
 */
export class RedisSyncBroker implements SyncBroker, SessionRevocationBus {
  readonly instanceId: string;
  private readonly channel: string;
  private readonly listeners = new Map<string, Set<SyncListener>>();
  private readonly revokedListeners = new Set<SessionsRevokedListener>();
  private readonly checkIntervalMs: number;
  private readonly signalSpreadMs: number;
  private readonly pendingSignals = new Set<ReturnType<typeof setTimeout>>();
  private subscribed = false;
  private hadSubscription = false;
  private resubscribing: Promise<void> | null = null;
  private probing: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private lastErrorLogAt = Number.NEGATIVE_INFINITY;
  private suppressedErrors = 0;

  constructor(private readonly deps: RedisSyncBrokerDeps) {
    this.channel = deps.channel ?? SYNC_CHANNEL;
    this.instanceId = deps.instanceId ?? crypto.randomUUID();
    this.checkIntervalMs = deps.resubscribeCheckIntervalMs ?? DEFAULT_RESUBSCRIBE_CHECK_INTERVAL_MS;
    this.signalSpreadMs = deps.resubscribeSignalSpreadMs ?? DEFAULT_RESUBSCRIBE_SIGNAL_SPREAD_MS;
  }

  /**
   * 구독을 시작한다. Redis가 아직 없어도 던지지 않는다 — 경고를 남기고 점검 주기마다 다시 시도한다
   * (Redis 장애가 BFF 기동 실패로 번지지 않게).
   */
  async start(): Promise<void> {
    // Bun RedisClient는 자동 재연결은 하지만 SUBSCRIBE를 다시 걸지 않는다 → 재연결마다 직접 건다.
    this.deps.subscriber.onconnect = () => {
      if (this.hadSubscription) void this.resubscribe();
    };
    this.timer = setInterval(() => void this.check(), this.checkIntervalMs);
    this.timer.unref?.();
    await this.resubscribe();
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.cancelPendingSignals();
    this.deps.subscriber.onconnect = null;
    if (this.subscribed) {
      try {
        await withTimeout(
          this.deps.subscriber.unsubscribe(this.channel),
          SUBSCRIBER_RESPONSE_TIMEOUT_MS,
          responseTimeoutError('unsubscribe'),
        );
      } catch {
        // 이미 끊긴 연결 — 닫기만 한다
      }
    }
    this.subscribed = false;
    this.deps.subscriber.close();
  }

  /** 현재 구독이 걸려 있는가(테스트·헬스 확인용) */
  get isSubscribed(): boolean {
    return this.subscribed;
  }

  subscribe(userId: string, listener: SyncListener): () => void {
    let set = this.listeners.get(userId);
    if (!set) {
      set = new Set();
      this.listeners.set(userId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0 && this.listeners.get(userId) === set) this.listeners.delete(userId);
    };
  }

  notify(userId: string): void {
    this.deliverChange(userId);
    this.publish('change', userId);
  }

  publishSessionsRevoked(userId: string): void {
    this.deliverRevoked(userId);
    this.publish('revoked', userId);
  }

  onSessionsRevoked(listener: SessionsRevokedListener): () => void {
    this.revokedListeners.add(listener);
    return () => {
      this.revokedListeners.delete(listener);
    };
  }

  private publish(type: SyncMessageType, userId: string): void {
    const message: SyncMessage = { v: 1, type, userId, origin: this.instanceId };
    this.deps.publisher.publish(this.channel, JSON.stringify(message)).catch((error: unknown) => {
      this.logError('sync_broker_publish_failed', error);
    });
  }

  private readonly onMessage = (raw: string): void => {
    const message = parseSyncMessage(raw);
    if (!message || message.origin === this.instanceId) return;
    if (message.type === 'change') this.deliverChange(message.userId);
    else this.deliverRevoked(message.userId);
  };

  private deliverChange(userId: string): void {
    const set = this.listeners.get(userId);
    if (!set) return;
    for (const listener of [...set]) safeCall(() => listener());
  }

  private deliverRevoked(userId: string): void {
    for (const listener of [...this.revokedListeners]) safeCall(() => listener(userId));
  }

  /** 재연결 뒤 — 끊긴 사이 놓친 변경을 커서로 따라잡게 모든 로컬 구독자에게 1회 신호 */
  private signalAllLocal(): void {
    this.cancelPendingSignals();
    for (const [userId, set] of this.listeners) {
      for (const listener of set) this.signalLater(userId, listener);
    }
  }

  private signalLater(userId: string, listener: SyncListener): void {
    const timer = setTimeout(
      () => {
        this.pendingSignals.delete(timer);
        if (this.listeners.get(userId)?.has(listener)) safeCall(listener);
      },
      Math.floor(Math.random() * this.signalSpreadMs),
    );
    this.pendingSignals.add(timer);
  }

  private cancelPendingSignals(): void {
    for (const timer of this.pendingSignals) clearTimeout(timer);
    this.pendingSignals.clear();
  }

  /** 점검 주기 본문 — 구독이 빠졌으면 다시 걸고, 걸려 있으면 연결이 응답하는지 확인한다 */
  private check(): Promise<void> {
    if (!this.subscribed || !this.deps.subscriber.connected) return this.resubscribe();
    return this.probe();
  }

  /** 응답을 기다리는 PING이 있으면 새로 보내지 않고 그 결과를 함께 기다린다 */
  private probe(): Promise<void> {
    this.probing ??= this.doProbe().finally(() => {
      this.probing = null;
    });
    return this.probing;
  }

  private async doProbe(): Promise<void> {
    try {
      await withTimeout(this.deps.subscriber.ping(), SUBSCRIBER_RESPONSE_TIMEOUT_MS, responseTimeoutError('ping'));
    } catch (error) {
      if (this.closed) return;
      // 응답하지 않는 연결에는 다시 SUBSCRIBE해도 답이 오지 않는다 — 닫고 새 연결에 구독을 다시 건다
      this.logError('sync_broker_heartbeat_failed', error);
      this.deps.subscriber.close();
      await this.resubscribe();
    }
  }

  private resubscribe(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.resubscribing ??= this.doResubscribe().finally(() => {
      this.resubscribing = null;
    });
    return this.resubscribing;
  }

  private async doResubscribe(): Promise<void> {
    this.subscribed = false;
    try {
      // 닫힌 클라이언트는 SUBSCRIBE만으로 다시 붙지 않는다 — 먼저 붙인다(자동 재연결 중이면 그것을 기다린다)
      if (!this.deps.subscriber.connected) {
        await withTimeout(this.deps.subscriber.connect(), SUBSCRIBER_RESPONSE_TIMEOUT_MS, responseTimeoutError('connect'));
      }
      // 클라이언트 쪽 리스너 등록을 비워 같은 메시지를 두 번 받지 않게 한 뒤 다시 건다
      // (구독 모드가 아니면 unsubscribe가 동기로 던진다 — 비울 것이 없다는 뜻이라 무시한다)
      if (this.hadSubscription) {
        try {
          await withTimeout(
            this.deps.subscriber.unsubscribe(this.channel),
            SUBSCRIBER_RESPONSE_TIMEOUT_MS,
            responseTimeoutError('unsubscribe'),
          );
        } catch {
          // 이미 구독이 풀린 연결
        }
      }
      await withTimeout(
        this.deps.subscriber.subscribe(this.channel, this.onMessage),
        SUBSCRIBER_RESPONSE_TIMEOUT_MS,
        responseTimeoutError('subscribe'),
      );
      if (this.closed) return;
      this.subscribed = true;
      if (this.hadSubscription) {
        this.deps.logger.info('sync_broker_resubscribed', { channel: this.channel });
        this.signalAllLocal();
      }
      this.hadSubscription = true;
    } catch (error) {
      this.logError('sync_broker_subscribe_failed', error);
    }
  }

  private logError(event: string, error: unknown): void {
    const now = Date.now();
    if (now - this.lastErrorLogAt < ERROR_LOG_INTERVAL_MS) {
      this.suppressedErrors += 1;
      return;
    }
    this.lastErrorLogAt = now;
    this.deps.logger.warn(event, {
      suppressed: this.suppressedErrors,
      message: error instanceof Error ? error.message : String(error),
    });
    this.suppressedErrors = 0;
  }
}

/** 채널 메시지 검증 — 형식이 다르면 버린다(다른 용도의 PUBLISH나 손상된 메시지가 오동작을 일으키지 않게) */
export function parseSyncMessage(raw: string): SyncMessage | null {
  if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_LENGTH) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = v.safeParse(syncMessageSchema, value);
  return result.success ? result.output : null;
}

function safeCall(fn: () => void): void {
  try {
    fn();
  } catch {
    // 한 리스너의 예외가 다른 연결의 신호·종료를 막지 않게 한다
  }
}

export type SyncBrokerBackend = 'redis' | 'memory';

export interface SyncBrokerBundle {
  broker: SyncBroker & SessionRevocationBus;
  backend: SyncBrokerBackend;
  /** T056: 종료 때 구독을 풀고 이 함수가 연 연결(발행·구독)을 모두 닫는다(T179). 인메모리는 할 일이 없다. */
  close(): Promise<void>;
}

/**
 * 동기화 브로커를 고른다 — 리프레시 저장소·레이트 리미터와 같은 opt-in: REDIS_URL이 있으면 Redis pub/sub,
 * 없으면 인메모리(단일 인스턴스). Redis일 때 발행은 공용 연결, 구독은 전용 연결 1개를 쓴다.
 */
export async function createSyncBroker({
  redisUrl,
  logger,
}: {
  redisUrl: string | null;
  logger: Pick<Logger, 'warn' | 'info'>;
}): Promise<SyncBrokerBundle> {
  if (!redisUrl) return { broker: new InMemorySyncBroker(), backend: 'memory', close: async () => {} };
  const publisher = createRedisClient(redisUrl, { name: 'sync-publish', logger });
  const broker = new RedisSyncBroker({
    publisher,
    // 구독 연결은 끊겨도 계속 다시 붙어야 한다(기본 재시도 10회로는 긴 장애 뒤 영영 끊긴다).
    // 그래도 클라이언트가 포기하면 start()의 점검 주기가 다시 연결하고 SUBSCRIBE를 건다.
    subscriber: new RedisClient(redisUrl, { maxRetries: MAX_SUBSCRIBER_RETRIES }),
    logger,
  });
  await broker.start();
  return {
    broker,
    backend: 'redis',
    close: async () => {
      try {
        await broker.close();
      } finally {
        publisher.close();
      }
    },
  };
}
