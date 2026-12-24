import type { RedisClient } from 'bun';
import type { Logger } from '#bff/platform/logging';
import { startHeartbeat } from '#bff/platform/redis/heartbeat';
import { withTimeout } from '#bff/platform/timeout';

/** 구독 연결의 응답 대기 상한(연결·SUBSCRIBE·UNSUBSCRIBE·PING) — 끊긴 연결에서 무한 대기하지 않게 */
const RESPONSE_TIMEOUT_MS = 5_000;

/** 구독 전용 연결이 쓰는 RedisClient 표면 — 테스트 더블을 쉽게 만들 수 있게 좁힌다 */
export type SubscriberClient = Pick<
  RedisClient,
  'subscribe' | 'unsubscribe' | 'ping' | 'connect' | 'connected' | 'close' | 'onconnect'
>;

export interface RedisSubscriptionDeps {
  /** 구독 전용 연결 — 구독 상태의 연결은 다른 명령을 못 쓰므로 반드시 별도 클라이언트 */
  client: SubscriberClient;
  channel: string;
  connectionName: string;
  logger: Pick<Logger, 'warn' | 'info'>;
  checkIntervalMs: number;
  onMessage: (raw: string) => void;
  onSubscribed: (when: { atStartup: boolean }) => void;
  onFailed: (error: unknown) => void;
}

/**
 * 구독 연결은 명령 연결과 같은 점검(startHeartbeat)을 쓴다 — 열려 보이지만 응답하지 않는 연결(반쯤 열린 연결)을
 * PING으로 알아차려 닫고 새로 붙는다. 다시 붙으면 heartbeat의 onConnect가 구독을 다시 건다(T183, T189, T192).
 * 구독 연결은 보내는 것이 없어 OS가 끊김을 알 길이 없다.
 */
export class RedisSubscription {
  private subscribed = false;
  private startupDone = false;
  private registration = 0;
  private resubscribing: Promise<void> | null = null;
  private heartbeat: { stop(): void } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(private readonly deps: RedisSubscriptionDeps) {}

  async start(): Promise<void> {
    const { client, connectionName, logger, checkIntervalMs } = this.deps;
    this.timer = setInterval(() => void this.check(), checkIntervalMs);
    this.timer.unref?.();
    this.heartbeat = startHeartbeat(client, {
      name: connectionName,
      logger,
      intervalMs: checkIntervalMs,
      timeoutMs: RESPONSE_TIMEOUT_MS,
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
    // 닫힌 연결에는 서버 쪽 구독이 없다 — UNSUBSCRIBE를 보내면 다시 붙기를 기다리게 된다
    if (this.live) {
      try {
        await answered('unsubscribe', this.deps.client.unsubscribe(this.deps.channel));
      } catch {
        // 이미 끊긴 연결 — 닫기만 한다
      }
    }
    this.subscribed = false;
    this.deps.client.close();
  }

  /**
   * 구독이 살아 있다 = 구독을 걸었고 그 연결이 열려 있다. heartbeat가 연결을 닫으면 이 객체가 모르는 사이 구독도 사라지므로
   * 두 조건을 함께 본다(T189). 점검·닫기·상태 확인이 모두 이 정의를 쓴다.
   */
  get live(): boolean {
    return this.subscribed && this.deps.client.connected;
  }

  /**
   * 점검 주기 본문 — 구독이 빠졌거나 연결이 끊겨 있으면 다시 건다. 연결이 응답하는지는 heartbeat가 본다.
   * 끊긴 동안 다시 걸지 못하면 onFailed를 부른다(연결 시도는 heartbeat와 겹쳐도 하나로 합쳐진다).
   */
  private check(): Promise<void> {
    return this.live ? Promise.resolve() : this.resubscribe();
  }

  private resubscribe(): Promise<void> {
    if (this.closed) return Promise.resolve();
    this.resubscribing ??= this.doResubscribe().finally(() => {
      this.resubscribing = null;
    });
    return this.resubscribing;
  }

  private async doResubscribe(): Promise<void> {
    const { client, channel, onMessage, onSubscribed, onFailed } = this.deps;
    this.subscribed = false;
    try {
      // 닫힌 클라이언트는 SUBSCRIBE만으로 다시 붙지 않는다 — 먼저 붙인다(자동 재연결 중이면 그것을 기다린다)
      if (!client.connected) await answered('connect', client.connect());
      // 클라이언트 쪽 리스너 등록을 비운 뒤 다시 건다. 구독 모드가 아니면(앞선 SUBSCRIBE의 답을 받지 못함) unsubscribe가 동기로
      // 던지고 앞선 등록은 남는다 — 그래서 메시지는 마지막에 건 등록으로만 받아 두 번 처리하지 않는다(T272)
      if (this.startupDone) {
        try {
          await answered('unsubscribe', client.unsubscribe(channel));
        } catch {
          // 이미 구독이 풀린 연결
        }
      }
      this.registration += 1;
      const registration = this.registration;
      const listen = (raw: string) => {
        if (registration === this.registration) onMessage(raw);
      };
      await answered('subscribe', client.subscribe(channel, listen));
      if (this.closed) return;
      this.subscribed = true;
      onSubscribed({ atStartup: !this.startupDone });
    } catch (error) {
      onFailed(error);
    }
  }
}

function answered<T>(command: string, reply: Promise<T>): Promise<T> {
  return withTimeout(reply, RESPONSE_TIMEOUT_MS, () => new Error(`redis ${command} timeout (${RESPONSE_TIMEOUT_MS}ms)`));
}
