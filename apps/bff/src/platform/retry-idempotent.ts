import { DomainError } from '#bff/platform/errors';

export interface RetryWindow {
  everyMs: number;
  withinMs: number;
}

export async function retryIdempotent<T>(work: () => Promise<T>, { everyMs, withinMs }: RetryWindow): Promise<T> {
  const startedAt = performance.now();
  for (let tried = 1; ; tried += 1) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof DomainError) throw error;
      const elapsedMs = performance.now() - startedAt;
      const nextMs = Math.max(tried * everyMs, elapsedMs);
      if (nextMs >= withinMs) throw error;
      await Bun.sleep(nextMs - elapsedMs);
    }
  }
}
