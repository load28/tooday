import type { SessionCutoff } from '#bff/modules/auth/ports';
import type { SessionCutoffCache } from '#bff/modules/auth/session-cutoff-cache/cache';
import { assertWritableCutoff, shouldReplaceCutoff } from '#bff/modules/auth/session-cutoff-cache/cutoff-value';

/** Redis가 없을 때 인스턴스 LRU 최대 항목 수 */
export const SESSION_CUTOFF_LRU_MAX_ENTRIES = 50_000;

interface LruEntry {
  value: SessionCutoff;
  expiresAt: number;
}

/** Redis가 없을 때의 인스턴스 로컬 LRU — 같은 인스턴스 변경은 즉시, 다른 인스턴스는 TTL 이내로 반영된다. */
export class LruSessionCutoffCache implements SessionCutoffCache {
  readonly backend = 'memory' as const;
  private readonly entries = new Map<string, LruEntry>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor({
    ttlMs,
    maxEntries = SESSION_CUTOFF_LRU_MAX_ENTRIES,
    now = Date.now,
  }: { ttlMs: number; maxEntries?: number; now?: () => number }) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.now = now;
  }

  get size(): number {
    return this.entries.size;
  }

  async get(userId: string): Promise<SessionCutoff | undefined> {
    const entry = this.live(userId);
    if (!entry) return undefined;
    // 최근 사용 순서로 옮긴다(Map은 삽입 순서를 유지한다)
    this.entries.delete(userId);
    this.entries.set(userId, entry);
    return entry.value;
  }

  async fill(userId: string, value: SessionCutoff): Promise<void> {
    if (this.live(userId)) return;
    this.store(userId, value);
  }

  async set(userId: string, value: SessionCutoff): Promise<void> {
    assertWritableCutoff(value);
    const current = this.live(userId);
    if (!shouldReplaceCutoff(current?.value, value)) {
      if (current) this.store(userId, current.value);
      return;
    }
    this.store(userId, value);
  }

  private live(userId: string): LruEntry | undefined {
    const entry = this.entries.get(userId);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(userId);
      return undefined;
    }
    return entry;
  }

  private store(userId: string, value: SessionCutoff): void {
    this.entries.delete(userId);
    this.entries.set(userId, { value, expiresAt: this.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }
}
