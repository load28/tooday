import type { LimitsConfig } from '#bff/platform/config/limits';

/**
 * 키(사용자)별 동시 연결 레지스트리 — 인스턴스 로컬 카운트.
 * tryAcquire가 성공하면 lease를 돌려준다. release는 여러 번 불려도 한 번만 반영된다
 * (abort·에러·정상 종료·closeAllForUser가 겹쳐도 카운트가 음수로 새거나 두 번 빠지지 않게).
 *
 * D 단위(비밀번호 변경·logoutAll·계정 삭제)는 `closeAllForUser(userId)`로
 * 이 인스턴스에서 해당 사용자의 열린 SSE 스트림을 즉시 종료한다.
 */
export interface ConnectionLease {
  release: () => void;
  close: () => void;
  /** 강제 종료 시 호출할 함수(예: stream.abort). closeAllForUser가 쓴다. */
  onClose: (abort: () => void) => void;
}

/** D가 쓰는 좁은 포트 — 이 인스턴스의 열린 SSE를 사용자 단위로 종료한다. */
export interface SseConnectionRegistry {
  closeAllForUser(userId: string): number;
}

const CLOSE_STEP_MS = 100;

interface LeaseState {
  leaseId: string;
  release: () => void;
  abort: (() => void) | null;
}

function closeEach(open: readonly LeaseState[]): number {
  for (const state of open) {
    state.abort?.();
    state.release();
  }
  return open.length;
}

export class ConnectionLimiter implements SseConnectionRegistry {
  private readonly leases = new Map<string, Map<string, LeaseState>>();
  private openCount = 0;
  private allClosed = false;

  constructor(private readonly limits: Pick<LimitsConfig, 'sseMaxConnectionsPerUser' | 'sseMaxConnections'>) {}

  get isFull(): boolean {
    return this.openCount >= this.limits.sseMaxConnections;
  }

  tryAcquire(key: string, { connectionId, leaseId }: { connectionId: string; leaseId: string }): ConnectionLease | null {
    const previous = this.leases.get(key)?.get(connectionId);
    if (previous) closeEach([previous]);
    if (this.isFull || this.count(key) >= this.limits.sseMaxConnectionsPerUser) return null;

    const held = this.leases.get(key) ?? new Map<string, LeaseState>();
    this.leases.set(key, held);

    const state: LeaseState = { leaseId, release: () => {}, abort: null };
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.openCount -= 1;
      held.delete(connectionId);
      if (held.size === 0) this.leases.delete(key);
    };
    state.release = release;
    held.set(connectionId, state);
    this.openCount += 1;

    return {
      release,
      close: () => {
        closeEach([state]);
      },
      onClose: (abort) => {
        // tryAcquire와 onClose 사이에 closeAllForUser가 이미 해제했거나 closeAll이 끝났으면, 등록이 늦어도 즉시 중단한다
        if (released || this.allClosed) {
          abort();
          return;
        }
        state.abort = abort;
      },
    };
  }

  /**
   * 이 인스턴스에서 해당 사용자의 열린 연결을 모두 중단하고 카운트를 정확히 한 번씩 되돌린다.
   * abort가 다시 release를 불러도 no-op이다. 열린 연결이 없으면 0.
   */
  closeAllForUser(userId: string): number {
    return closeEach([...(this.leases.get(userId)?.values() ?? [])]);
  }

  close(key: string, leaseId: string): void {
    closeEach([...(this.leases.get(key)?.values() ?? [])].filter((state) => state.leaseId === leaseId));
  }

  /**
   * T056: 이 인스턴스의 열린 연결을 모두 닫는다(종료 시). 클라이언트는 다시 붙으며 다른 Pod로 간다.
   * 모두가 한꺼번에 다시 붙지 않게 spreadMs에 나눠 닫는다(T347).
   * 닫은 연결 수를 돌려준다.
   */
  async closeAll({ spreadMs, sleep }: { spreadMs: number; sleep: (ms: number) => Promise<unknown> }): Promise<number> {
    let closed = 0;
    for (let stepsLeft = Math.max(1, Math.floor(spreadMs / CLOSE_STEP_MS)); stepsLeft > 0; stepsLeft -= 1) {
      const open = [...this.leases.values()].flatMap((held) => [...held.values()]);
      closed += closeEach(open.slice(0, Math.ceil(open.length / stepsLeft)));
      if (this.leases.size === 0) break;
      await sleep(CLOSE_STEP_MS);
    }
    this.allClosed = true;
    return closed;
  }

  count(key: string): number {
    return this.leases.get(key)?.size ?? 0;
  }
}
