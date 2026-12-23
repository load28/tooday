/** 대기열이 찼거나(queue_full) 대기 상한을 넘겼다(wait_timeout) — 호출자가 503 등으로 바꾼다 */
export type SemaphoreRejectionReason = 'queue_full' | 'wait_timeout';

export class SemaphoreRejectedError extends Error {
  constructor(readonly reason: SemaphoreRejectionReason) {
    super(`semaphore rejected: ${reason}`);
    this.name = 'SemaphoreRejectedError';
  }
}

export interface BoundedSemaphoreOptions {
  /** 동시에 실행할 수 있는 작업 수 */
  concurrency: number;
  /** 실행을 기다릴 수 있는 작업 수 — 넘으면 즉시 queue_full */
  queueLimit: number;
  /** 대기 상한(ms) — 넘으면 대기열에서 빠지며 wait_timeout */
  maxWaitMs: number;
}

interface Waiter {
  grant: () => void;
}

/**
 * 인스턴스 로컬 세마포어 + 대기열 (T052 C).
 *
 * 비싼 작업(argon2 해시 1회 64MB)의 동시 실행 수를 고정해 메모리 사용 상한을 정한다.
 * argon2는 대기열도 유한하게 둬서, 몰린 요청은 메모리를 쌓지 않고 바로 거절된다. FIFO로 슬롯을 넘긴다.
 */
export class BoundedSemaphore {
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(private readonly options: BoundedSemaphoreOptions) {}

  /** 지금 실행 중인 작업 수 (테스트·관측용) */
  get activeCount(): number {
    return this.active;
  }

  /** 지금 기다리는 작업 수 (테스트·관측용) */
  get queuedCount(): number {
    return this.waiters.length;
  }

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.acquire(signal);
    try {
      return await task();
    } finally {
      this.release();
    }
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.active < this.options.concurrency && this.waiters.length === 0) {
      this.active += 1;
      return Promise.resolve();
    }
    if (this.waiters.length >= this.options.queueLimit) {
      return Promise.reject(new SemaphoreRejectedError('queue_full'));
    }
    return new Promise<void>((resolve, reject) => {
      const stopWaiting = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', leave);
      };
      const giveUp = (reason: unknown) => {
        stopWaiting();
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        reject(reason);
      };
      const leave = () => giveUp(signal?.reason);
      const waiter: Waiter = {
        grant: () => {
          stopWaiting();
          resolve();
        },
      };
      const timer = setTimeout(() => giveUp(new SemaphoreRejectedError('wait_timeout')), this.options.maxWaitMs);
      signal?.addEventListener('abort', leave, { once: true });
      this.waiters.push(waiter);
    });
  }

  private release(): void {
    const next = this.waiters.shift();
    // 기다리는 작업이 있으면 슬롯을 그대로 넘긴다(active 유지) — 새 요청이 끼어들지 못한다
    if (next) next.grant();
    else this.active -= 1;
  }
}
