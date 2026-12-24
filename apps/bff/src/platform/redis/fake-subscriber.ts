import type { RedisClient } from 'bun';
import type { SubscriberClient } from '#bff/platform/redis/subscription';

/**
 * 구독 연결 테스트 더블 — 재연결(onconnect)과 구독 실패, 응답하지 않는 연결(PING·연결 무응답)을 흉내 낸다.
 * Bun RedisClient처럼 닫힌 연결의 SUBSCRIBE는 거절하고, 닫으면 대기 중인 PING을 거절한다.
 * 연결도 Bun처럼 겹친 connect는 진행 중인 시도 하나를 같이 기다리고, 이미 붙어 있으면 바로 이행한다.
 */
export class FakeSubscriber implements SubscriberClient {
  connected = true;
  onconnect: ((this: RedisClient) => void) | null = null;
  subscribeCalls = 0;
  failNext = 0;
  pingResponds = true;
  /** PING이 이 오류로 답한다(예: BUSY) */
  pingError: Error | null = null;
  connectResponds = true;
  unsubscribeResponds = true;
  inSubscriberMode = true;
  subscribeResponds = true;
  readonly events: string[] = [];
  listener: ((message: string, channel: string) => void) | null = null;
  private answerSubscribe = () => {};
  private answerUnsubscribe = () => {};
  private readonly pendingPings = new Set<{ resolve: (answer: 'PONG') => void; reject: (error: Error) => void }>();
  private pendingConnect: { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } | null = null;
  async subscribe(_channel: string | string[], listener: (message: string, channel: string) => void): Promise<number> {
    this.events.push('subscribe');
    this.subscribeCalls += 1;
    if (!this.connected) throw new Error('Connection closed');
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error('connection refused');
    }
    if (!this.subscribeResponds) {
      await new Promise<void>((resolve) => {
        this.answerSubscribe = resolve;
      });
    }
    this.listener = listener;
    return 1;
  }
  allowSubscribe(): void {
    this.subscribeResponds = true;
    this.answerSubscribe();
  }
  // biome-ignore lint/suspicious/noExplicitAny: RedisClient.unsubscribe 오버로드를 그대로 받는다
  unsubscribe(..._args: any[]): Promise<void> {
    this.events.push('unsubscribe');
    if (!this.inSubscriberMode) throw new Error('not in subscriber mode');
    return this.finishUnsubscribe();
  }
  private async finishUnsubscribe(): Promise<void> {
    if (!this.unsubscribeResponds) {
      await new Promise<void>((resolve) => {
        this.answerUnsubscribe = resolve;
      });
    }
    this.listener = null;
  }
  allowUnsubscribe(): void {
    this.unsubscribeResponds = true;
    this.answerUnsubscribe();
  }
  ping(): Promise<'PONG'> {
    this.events.push('ping');
    if (this.pingError) return Promise.reject(this.pingError);
    if (this.pingResponds) return Promise.resolve('PONG');
    return new Promise((resolve, reject) => this.pendingPings.add({ resolve, reject }));
  }
  allowPing(): void {
    this.pingResponds = true;
    for (const { resolve } of this.pendingPings) resolve('PONG');
    this.pendingPings.clear();
  }
  connect(): Promise<void> {
    if (this.connected) return Promise.resolve();
    if (this.pendingConnect) return this.pendingConnect.promise;
    this.events.push('connect');
    let resolve = () => {};
    let reject: (error: Error) => void = () => {};
    const promise = new Promise<void>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    this.pendingConnect = { promise, resolve, reject };
    if (this.connectResponds) queueMicrotask(() => this.finishConnect());
    return promise;
  }
  /** 멈춰 있던 연결 시도가 붙는다 — 그 시도를 기다리던 호출이 모두 이행한다 */
  allowConnect(): void {
    this.connectResponds = true;
    this.finishConnect();
  }
  private finishConnect(): void {
    const attempt = this.pendingConnect;
    if (!attempt) return;
    this.pendingConnect = null;
    this.connected = true;
    this.listener = null;
    this.onconnect?.call(this as unknown as RedisClient);
    attempt.resolve();
  }
  /** 닫으면 진행 중인 연결 시도도 거절된다(57회차 실측: 분단 중 heartbeat가 닫으면 브로커의 connect가 `Connection closed`) */
  close(): void {
    this.events.push('close');
    this.connected = false;
    for (const { reject } of this.pendingPings) reject(new Error('Connection closed'));
    this.pendingPings.clear();
    const attempt = this.pendingConnect;
    this.pendingConnect = null;
    attempt?.reject(new Error('Connection closed'));
  }
  /** 구독 모드에서 오류 응답(BUSY)을 받은 Bun처럼 연결이 닫히고, 기다리던 PING은 답 없이 남고, 자동 재연결은 없다(57회차 실측) */
  dropBySubscribeModeError(): void {
    this.connected = false;
    this.listener = null;
  }
  reconnect(): void {
    this.listener = null; // 서버는 새 연결에 구독을 이어 주지 않는다
    this.onconnect?.call(this as unknown as RedisClient);
  }
}
