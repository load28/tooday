import { RedisClient } from 'bun';
import * as v from 'valibot';
import { createThrottledWarn, type ThrottledWarn } from '#bff/platform/log-throttle';
import { errorMessage, type Logger } from '#bff/platform/logging';
import { createRedisClient } from '#bff/platform/redis/client';
import { startHeartbeat } from '#bff/platform/redis/heartbeat';
import {
  InMemorySyncBroker,
  type SessionRevocationBus,
  type SessionsRevokedListener,
  type SyncBroker,
  type SyncListener,
} from '#bff/platform/old-sync-broker';
import { withTimeout } from '#bff/platform/timeout';

/** 모든 인스턴스가 공유하는 단일 pub/sub 채널 (T052 A — `sync:{userId}` 채널 대신 payload에 userId) */
export const SYNC_CHANNEL = 'sync';

/**
 * 구독 상태 점검 주기 — 재연결 뒤 구독이 빠졌거나 처음 구독이 실패했으면 다시 건다.
 * 구독 연결의 PING 점검(startHeartbeat)도 같은 주기로 돈다(T189)
 */
export const DEFAULT_RESUBSCRIBE_CHECK_INTERVAL_MS = 5_000;
export const DEFAULT_RESUBSCRIBE_SIGNAL_SPREAD_MS = 5_000;
/** 구독 연결의 응답 대기 상한(연결·SUBSCRIBE·UNSUBSCRIBE·PING) — 끊긴 연결에서 무한 대기하지 않게 */
const SUBSCRIBER_RESPONSE_TIMEOUT_MS = 5_000;
const responseTimeoutError = (command: string) => () =>
  new Error(`redis ${command} timeout (${SUBSCRIBER_RESPONSE_TIMEOUT_MS}ms)`);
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

type SyncBrokerWarning = 'sync_broker_publish_failed' | 'sync_broker_subscribe_failed';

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
 * - 구독이 걸릴 때마다 모든 로컬 구독자에게 신호를 1회 보낸다 — 다시 붙은 때도, 기동 때 못 건 구독이 뒤늦게 걸린 때도(T272).
 *   구독이 없던 사이 놓친 변경은 클라이언트가 자기 커서로 따라잡는다(신호 유실·중복은 커서가 흡수).
 * - 구독 연결은 명령 연결과 같은 점검(startHeartbeat)을 쓴다 — 열려 보이지만 응답하지 않는 연결(반쯤 열린 연결)을
 *   PING으로 알아차려 닫고 새로 붙는다. 다시 붙으면 heartbeat의 onConnect가 구독을 다시 건다(T183, T189, T192).
 *   구독 연결은 보내는 것이 없어 OS가 끊김을 알 길이 없다.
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
  private startupDone = false;
  private registration = 0;
  private resubscribing: Promise<void> | null = null;
  private heartbeat: { stop(): void } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  private readonly warnThrottled: ThrottledWarn<SyncBrokerWarning>;

  constructor(private readonly deps: RedisSyncBrokerDeps) {
    this.channel = deps.channel ?? SYNC_CHANNEL;
    this.instanceId = deps.instanceId ?? crypto.randomUUID();
    this.checkIntervalMs = deps.resubscribeCheckIntervalMs ?? DEFAULT_RESUBSCRIBE_CHECK_INTERVAL_MS;
    this.signalSpreadMs = deps.resubscribeSignalSpreadMs ?? DEFAULT_RESUBSCRIBE_SIGNAL_SPREAD_MS;
    this.warnThrottled = createThrottledWarn({ logger: deps.logger });
  }

  /**
   * 구독을 시작한다. Redis가 아직 없어도 던지지 않는다 — 경고를 남기고 점검 주기마다 다시 시도한다
   * (Redis 장애가 BFF 기동 실패로 번지지 않게).
   */
  async start(): Promise<void> {
    this.timer = setInterval(() => void this.check(), this.checkIntervalMs);
    this.timer.unref?.();
    this.heartbeat = startHeartbeat(this.deps.subscriber, {
      name: 'sync-subscribe',
      logger: this.deps.logger,
      intervalMs: this.checkIntervalMs,
      timeoutMs: SUBSCRIBER_RESPONSE_TIMEOUT_MS,
      // Bun RedisClient는 자동 재연결은 하지만 SUBSCRIBE를 다시 걸지 않는다 → 재연결마다 직접 건다.
      // onconnect는 heartbeat가 연결 세대를 세려고 맡으므로 여기로 받는다(T192)
      onConnect: () => void this.resubscribe(),
    });
    await this.resubscribe();
    this.startupDone = true;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.heartbeat?.stop();
    this.heartbeat = null;
    this.cancelPendingSignals();
    // 닫힌 연결에는 서버 쪽 구독이 없다 — UNSUBSCRIBE를 보내면 다시 붙기를 기다리게 된다
    if (this.subscriptionLive) {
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
    return this.subscriptionLive;
  }

  /**
   * 구독이 살아 있다 = 구독을 걸었고 그 연결이 열려 있다. heartbeat가 연결을 닫으면 브로커가 모르는 사이 구독도 사라지므로
   * 두 조건을 함께 본다(T189). 점검·닫기·상태 확인이 모두 이 정의를 쓴다.
   */
  private get subscriptionLive(): boolean {
    return this.subscribed && this.deps.subscriber.connected;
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

  private onMessage(raw: string): void {
    const message = parseSyncMessage(raw);
    if (!message || message.origin === this.instanceId) return;
    if (message.type === 'change') this.deliverChange(message.userId);
    else this.deliverRevoked(message.userId);
  }

  private deliverChange(userId: string): void {
    const set = this.listeners.get(userId);
    if (!set) return;
    for (const listener of [...set]) safeCall(() => listener());
  }

  private deliverRevoked(userId: string): void {
    for (const listener of [...this.revokedListeners]) safeCall(() => listener(userId));
  }

  /** 구독이 걸린 뒤 — 구독이 없던 사이 놓친 변경을 커서로 따라잡게 모든 로컬 구독자에게 1회 신호 */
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

  /**
   * 점검 주기 본문 — 구독이 빠졌거나 연결이 끊겨 있으면 다시 건다. 연결이 응답하는지는 heartbeat가 본다.
   * 끊긴 동안 다시 걸지 못하면 sync_broker_subscribe_failed가 남는다(연결 시도는 heartbeat와 겹쳐도 하나로 합쳐진다).
   */
  private check(): Promise<void> {
    return this.subscriptionLive ? Promise.resolve() : this.resubscribe();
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
      // 클라이언트 쪽 리스너 등록을 비운 뒤 다시 건다. 구독 모드가 아니면(앞선 SUBSCRIBE의 답을 받지 못함) unsubscribe가 동기로
      // 던지고 앞선 등록은 남는다 — 그래서 메시지는 마지막에 건 등록으로만 받아 두 번 처리하지 않는다(T272)
      if (this.startupDone) {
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
      this.registration += 1;
      const registration = this.registration;
      await withTimeout(
        this.deps.subscriber.subscribe(this.channel, (raw) => {
          if (registration === this.registration) this.onMessage(raw);
        }),
        SUBSCRIBER_RESPONSE_TIMEOUT_MS,
        responseTimeoutError('subscribe'),
      );
      if (this.closed) return;
      this.subscribed = true;
      if (this.startupDone) this.deps.logger.info('sync_broker_resubscribed', { channel: this.channel });
      this.signalAllLocal();
    } catch (error) {
      this.logError('sync_broker_subscribe_failed', error);
    }
  }

  /** 경고는 이름마다 1분에 한 번 — 발행·구독 실패가 서로를 가리지 않게(T186) */
  private logError(event: SyncBrokerWarning, error: unknown): void {
    this.warnThrottled(event, { message: errorMessage(error) });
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
