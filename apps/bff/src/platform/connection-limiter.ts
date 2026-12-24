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
  /** 강제 종료 시 호출할 함수(예: stream.abort). closeAllForUser가 쓴다. */
  onClose: (abort: () => void) => void;
}

/** D가 쓰는 좁은 포트 — 이 인스턴스의 열린 SSE를 사용자 단위로 종료한다. */
export interface SseConnectionRegistry {
  closeAllForUser(userId: string): number;
}

const CLOSE_STEP_MS = 100;

interface LeaseState {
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
  private readonly counts = new Map<string, number>();
  private readonly leases = new Map<string, Set<LeaseState>>();
  private allClosed = false;

  constructor(private readonly maxPerKey: number) {}

  tryAcquire(key: string): ConnectionLease | null {
    const current = this.counts.get(key) ?? 0;
    if (current >= this.maxPerKey) return null;
    this.counts.set(key, current + 1);

    const set = this.leases.get(key) ?? new Set<LeaseState>();
    this.leases.set(key, set);

    const state: LeaseState = { release: () => {}, abort: null };
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      set.delete(state);
      if (set.size === 0) this.leases.delete(key);
      const next = (this.counts.get(key) ?? 1) - 1;
      if (next <= 0) this.counts.delete(key);
      else this.counts.set(key, next);
    };
    state.release = release;
    set.add(state);

    return {
      release,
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
    const set = this.leases.get(userId);
    if (!set || set.size === 0) return 0;
    return closeEach([...set]);
  }

  /**
   * T056: 이 인스턴스의 열린 연결을 모두 닫는다(종료 시). 클라이언트는 다시 붙으며 다른 Pod로 간다.
   * 모두가 한꺼번에 다시 붙지 않게 spreadMs에 나눠 닫는다(T347).
   * 닫은 연결 수를 돌려준다.
   */
  async closeAll({ spreadMs, sleep }: { spreadMs: number; sleep: (ms: number) => Promise<unknown> }): Promise<number> {
    let closed = 0;
    for (let stepsLeft = Math.max(1, Math.floor(spreadMs / CLOSE_STEP_MS)); stepsLeft > 0; stepsLeft -= 1) {
      const open = [...this.leases.values()].flatMap((leases) => [...leases]);
      closed += closeEach(open.slice(0, Math.ceil(open.length / stepsLeft)));
      if (this.leases.size === 0) break;
      await sleep(CLOSE_STEP_MS);
    }
    this.allClosed = true;
    return closed;
  }

  count(key: string): number {
    return this.counts.get(key) ?? 0;
  }
}
