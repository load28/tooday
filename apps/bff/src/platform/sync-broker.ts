import { createThrottledWarn, type ThrottledWarn } from '#bff/platform/log-throttle';
import { errorMessage, type Logger } from '#bff/platform/logging';

/*
 * 위치 근거(platform 유지): 현재 유일한 notify 소비처는 task 모듈이지만, "유저별 데이터
 * 변경 신호"는 도메인에 무관한 전송 계약이다. app 셸의 SSE 채널(`/sync/events`)이 이 포트를
 * 직접 소비하고, seq+커서 동기화 원리는 태스크 공유 등 타 도메인으로 재사용될 설계다
 * (docs/task-sharing-architecture.md). task 모듈로 내리면 app 셸·trpc 조립이 도메인 모듈을
 * 역으로 참조하게 되므로 platform에 둔다.
 */
export type SyncListener = () => void;

/**
 * "이 유저의 데이터가 바뀌었다"를 중계하는 신호 브로커(포트).
 * 데이터는 싣지 않는다 — 신호를 받은 클라이언트가 자기 커서로 델타를 당긴다.
 * 신호가 유실·중복돼도 커서가 진실이므로 정합성에 영향이 없다.
 *
 * 다중 인스턴스 배포에서는 Redis pub/sub 어댑터(`RedisSyncBroker`, T052 A)로 갈아끼운다 —
 * 소비처는 이 계약에만 의존하므로 표면이 그대로다.
 */
export interface SyncBroker {
  subscribe(userId: string, listener: SyncListener): () => void;
  notify(userId: string): void;
}

export type SessionsRevokedListener = (userId: string) => void;

/**
 * 세션 폐기 브로드캐스트(T052 A) — changePassword·logoutAll·deleteAccount가 발행하면
 * 모든 인스턴스(발행한 인스턴스 포함)의 리스너가 그 사용자의 열린 SSE를 즉시 끊는다.
 * 발행한 인스턴스의 리스너는 동기로 먼저 불린다(응답 전에 로컬 연결이 끊긴다).
 */
export interface SessionRevocationBus {
  publishSessionsRevoked(userId: string): void;
  onSessionsRevoked(listener: SessionsRevokedListener): () => void;
}

export interface TakenSeat {
  userId: string;
  leaseId: string;
}

export type SeatTakenListener = (seat: TakenSeat) => void;

export interface SeatTakeoverBus {
  publishSeatTaken(seat: TakenSeat): void;
  onSeatTaken(listener: SeatTakenListener): () => void;
}

/**
 * 프로세스 안에서만 신호를 중계하는 인메모리 어댑터 — 단일 인스턴스 배포용.
 * 여러 인스턴스일 때는 RedisSyncBroker가 자기 인스턴스 안의 전달을 이 브로커에 맡긴다.
 */
export class InMemorySyncBroker implements SyncBroker, SessionRevocationBus, SeatTakeoverBus {
  private readonly listeners = new Map<string, Set<SyncListener>>();
  private readonly revokedListeners = new Set<SessionsRevokedListener>();
  private readonly seatTakenListeners = new Set<SeatTakenListener>();
  private readonly warnThrottled: ThrottledWarn<'sync_broker_listener_failed'>;

  constructor({ logger }: { logger: Pick<Logger, 'warn'> }) {
    this.warnThrottled = createThrottledWarn({ logger });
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
    for (const listener of [...(this.listeners.get(userId) ?? [])]) this.deliver(listener);
  }

  signalsForEachListener(): SyncListener[] {
    return [...this.listeners].flatMap(([userId, set]) =>
      [...set].map((listener) => () => {
        if (this.listeners.get(userId)?.has(listener)) this.deliver(listener);
      }),
    );
  }

  publishSessionsRevoked(userId: string): void {
    for (const listener of [...this.revokedListeners]) this.deliver(() => listener(userId));
  }

  onSessionsRevoked(listener: SessionsRevokedListener): () => void {
    this.revokedListeners.add(listener);
    return () => {
      this.revokedListeners.delete(listener);
    };
  }

  publishSeatTaken(seat: TakenSeat): void {
    for (const listener of [...this.seatTakenListeners]) this.deliver(() => listener(seat));
  }

  onSeatTaken(listener: SeatTakenListener): () => void {
    this.seatTakenListeners.add(listener);
    return () => {
      this.seatTakenListeners.delete(listener);
    };
  }

  /** 한 리스너의 예외가 다른 연결의 신호·종료를 막지 않게 한다 */
  private deliver(call: () => void): void {
    try {
      call();
    } catch (error) {
      this.warnThrottled('sync_broker_listener_failed', { message: errorMessage(error) });
    }
  }
}
