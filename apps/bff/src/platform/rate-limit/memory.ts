import type { RateLimiter, RateLimitResult } from '@bff/platform/rate-limit/ports';

interface WindowState {
  count: number;
  resetAt: number;
}

const SWEEP_INTERVAL_MS = 60 * 1000;

/**
 * 메모리 고정 윈도 리미터 — 테스트·단일 인스턴스용, 그리고 Redis 장애 시 로그인·가입의 대체 카운터.
 * 만료된 윈도는 주기적으로(최대 1분마다 한 번, hit 시점에) 지워 키가 무한히 쌓이지 않게 한다.
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly windows = new Map<string, WindowState>();
  private readonly now: () => number;
  private nextSweepAt: number;

  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.now = now;
    this.nextSweepAt = now() + SWEEP_INTERVAL_MS;
  }

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = this.now();
    this.sweep(now);
    let state = this.windows.get(key);
    if (!state || state.resetAt <= now) {
      state = { count: 0, resetAt: now + windowMs };
      this.windows.set(key, state);
    }
    state.count += 1;
    if (state.count <= limit) return { allowed: true, retryAfterMs: 0 };
    return { allowed: false, retryAfterMs: Math.max(1, state.resetAt - now) };
  }

  /** 테스트·진단용 — 현재 들고 있는 키 목록 */
  keys(): string[] {
    return [...this.windows.keys()];
  }

  private sweep(now: number): void {
    if (now < this.nextSweepAt) return;
    this.nextSweepAt = now + SWEEP_INTERVAL_MS;
    for (const [key, state] of this.windows) {
      if (state.resetAt <= now) this.windows.delete(key);
    }
  }
}
