import { RedisClient } from 'bun';
import type { RedisConfig } from '#bff/platform/config/redis';
import { createThrottledWarn, type ThrottledWarn } from '#bff/platform/log-throttle';
import { errorMessage, type Logger } from '#bff/platform/logging';
import { createRedisClient, UNLIMITED_REDIS_RETRIES } from '#bff/platform/redis/client';
import { RedisSubscription, type SubscriberClient } from '#bff/platform/redis/subscription';
import {
  InMemorySyncBroker,
  type SeatTakenListener,
  type SeatTakeoverBus,
  type SessionRevocationBus,
  type SessionsRevokedListener,
  type SyncBroker,
  type SyncListener,
  type TakenSeat,
} from '#bff/platform/sync-broker';
import { parseSyncMessage, type SyncEvent, type SyncMessage } from '#bff/platform/sync-message';

/** 모든 인스턴스가 공유하는 단일 pub/sub 채널 (T052 A — `sync:{userId}` 채널 대신 payload에 userId) */
export const SYNC_CHANNEL = 'sync';

/**
 * 구독 상태 점검 주기 — 재연결 뒤 구독이 빠졌거나 처음 구독이 실패했으면 다시 건다.
 * 구독 연결의 PING 점검(startHeartbeat)도 같은 주기로 돈다(T189)
 */
export const DEFAULT_RESUBSCRIBE_CHECK_INTERVAL_MS = 5_000;
export const DEFAULT_RESUBSCRIBE_SIGNAL_SPREAD_MS = 5_000;

type SyncBrokerWarning = 'sync_broker_publish_failed' | 'sync_broker_subscribe_failed';

export interface RedisSyncBrokerDeps {
  /** 일반 명령 연결(PUBLISH). 캐시 등 다른 용도와 공유해도 된다. */
  publisher: Pick<RedisClient, 'publish'>;
  /** 구독 전용 연결 — 구독 상태의 연결은 다른 명령을 못 쓰므로 반드시 별도 클라이언트 */
  subscriber: SubscriberClient;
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
 * - 구독이 걸릴 때마다 모든 로컬 구독자에게 신호를 1회 보낸다 — 다시 붙은 때도, 기동 때 못 건 구독이 뒤늦게 걸린 때도(T272).
 *   구독이 없던 사이 놓친 변경은 클라이언트가 자기 커서로 따라잡는다(신호 유실·중복은 커서가 흡수).
 * - 끊긴 사이 놓친 폐기 알림은 되살릴 수 없다 — 그 연결은 SSE가 핑마다 하는 세션 확인이 닫는다.
 */
export class RedisSyncBroker implements SyncBroker, SessionRevocationBus, SeatTakeoverBus {
  readonly instanceId: string;
  private readonly channel: string;
  private readonly local: InMemorySyncBroker;
  private readonly subscription: RedisSubscription;
  private readonly signalSpreadMs: number;
  private readonly pendingSignals = new Set<ReturnType<typeof setTimeout>>();
  private readonly warnThrottled: ThrottledWarn<SyncBrokerWarning>;

  constructor(private readonly deps: RedisSyncBrokerDeps) {
    this.channel = deps.channel ?? SYNC_CHANNEL;
    this.instanceId = deps.instanceId ?? crypto.randomUUID();
    this.signalSpreadMs = deps.resubscribeSignalSpreadMs ?? DEFAULT_RESUBSCRIBE_SIGNAL_SPREAD_MS;
    this.warnThrottled = createThrottledWarn({ logger: deps.logger });
    this.local = new InMemorySyncBroker({ logger: deps.logger });
    this.subscription = new RedisSubscription({
      client: deps.subscriber,
      channel: this.channel,
      connectionName: 'sync-subscribe',
      logger: deps.logger,
      checkIntervalMs: deps.resubscribeCheckIntervalMs ?? DEFAULT_RESUBSCRIBE_CHECK_INTERVAL_MS,
      onMessage: (raw) => this.receive(raw),
      onSubscribed: ({ atStartup }) => {
        if (!atStartup) deps.logger.info('sync_broker_resubscribed', { channel: this.channel });
        this.catchUpLocal();
      },
      onFailed: (error) => this.logError('sync_broker_subscribe_failed', error),
    });
  }

  /**
   * 구독을 시작한다. Redis가 아직 없어도 던지지 않는다 — 경고를 남기고 점검 주기마다 다시 시도한다
   * (Redis 장애가 BFF 기동 실패로 번지지 않게).
   */
  start(): Promise<void> {
    return this.subscription.start();
  }

  close(): Promise<void> {
    this.cancelPendingSignals();
    return this.subscription.close();
  }

  /** 현재 구독이 걸려 있는가(테스트·헬스 확인용) */
  get isSubscribed(): boolean {
    return this.subscription.live;
  }

  subscribe(userId: string, listener: SyncListener): () => void {
    return this.local.subscribe(userId, listener);
  }

  notify(userId: string): void {
    this.broadcast({ type: 'change', userId });
  }

  publishSessionsRevoked(userId: string): void {
    this.broadcast({ type: 'revoked', userId });
  }

  onSessionsRevoked(listener: SessionsRevokedListener): () => void {
    return this.local.onSessionsRevoked(listener);
  }

  publishSeatTaken(seat: TakenSeat): void {
    this.broadcast({ type: 'seat-taken', ...seat });
  }

  onSeatTaken(listener: SeatTakenListener): () => void {
    return this.local.onSeatTaken(listener);
  }

  private broadcast(event: SyncEvent): void {
    this.deliverLocally(event);
    this.publish({ v: 1, origin: this.instanceId, ...event });
  }

  private publish(message: SyncMessage): void {
    this.deps.publisher.publish(this.channel, JSON.stringify(message)).catch((error: unknown) => {
      this.logError('sync_broker_publish_failed', error);
    });
  }

  private receive(raw: string): void {
    const message = parseSyncMessage(raw);
    if (!message || message.origin === this.instanceId) return;
    this.deliverLocally(message);
  }

  private deliverLocally(event: SyncEvent): void {
    switch (event.type) {
      case 'change':
        this.local.notify(event.userId);
        break;
      case 'revoked':
        this.local.publishSessionsRevoked(event.userId);
        break;
      case 'seat-taken':
        this.local.publishSeatTaken(event);
        break;
      default:
        event satisfies never;
    }
  }

  /** 구독이 걸린 뒤 — 구독이 없던 사이 놓친 변경을 커서로 따라잡게 모든 로컬 구독자에게 1회 신호 */
  private catchUpLocal(): void {
    this.cancelPendingSignals();
    for (const signal of this.local.signalsForEachListener()) this.signalLater(signal);
  }

  private signalLater(signal: SyncListener): void {
    const timer = setTimeout(
      () => {
        this.pendingSignals.delete(timer);
        signal();
      },
      Math.floor(Math.random() * this.signalSpreadMs),
    );
    this.pendingSignals.add(timer);
  }

  private cancelPendingSignals(): void {
    for (const timer of this.pendingSignals) clearTimeout(timer);
    this.pendingSignals.clear();
  }

  /** 경고는 이름마다 1분에 한 번 — 발행·구독 실패가 서로를 가리지 않게(T186) */
  private logError(event: SyncBrokerWarning, error: unknown): void {
    this.warnThrottled(event, { message: errorMessage(error) });
  }
}

export type SyncBrokerBackend = 'redis' | 'memory';

export interface SyncBrokerBundle {
  broker: SyncBroker & SessionRevocationBus & SeatTakeoverBus;
  backend: SyncBrokerBackend;
  /** T056: 종료 때 구독을 풀고 이 함수가 연 연결(발행·구독)을 모두 닫는다(T179). 인메모리는 할 일이 없다. */
  close(): Promise<void>;
}

/**
 * 동기화 브로커를 고른다 — 리프레시 저장소·레이트 리미터와 같은 opt-in: REDIS_URL이 있으면 Redis pub/sub,
 * 없으면 인메모리(단일 인스턴스). Redis일 때 발행은 공용 연결, 구독은 전용 연결 1개를 쓴다.
 */
export async function createSyncBroker(
  { redisUrl }: Pick<RedisConfig, 'redisUrl'>,
  { logger }: { logger: Pick<Logger, 'warn' | 'info'> },
): Promise<SyncBrokerBundle> {
  if (!redisUrl) return { broker: new InMemorySyncBroker({ logger }), backend: 'memory', close: async () => {} };
  const publisher = createRedisClient(redisUrl, { name: 'sync-publish', logger });
  const broker = new RedisSyncBroker({
    publisher,
    // 구독 연결은 끊겨도 계속 다시 붙어야 한다(기본 재시도 10회로는 긴 장애 뒤 영영 끊긴다).
    // 그래도 클라이언트가 포기하면 start()의 점검 주기가 다시 연결하고 SUBSCRIBE를 건다.
    subscriber: new RedisClient(redisUrl, { maxRetries: UNLIMITED_REDIS_RETRIES }),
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
