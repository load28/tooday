export interface ReadRetryWindow {
  everyMs: number;
  withinMs: number;
}

export async function retryRead<T>(read: () => Promise<T>, { everyMs, withinMs }: ReadRetryWindow): Promise<T> {
  const startedAt = performance.now();
  for (let asked = 1; ; asked += 1) {
    try {
      return await read();
    } catch (error) {
      const elapsedMs = performance.now() - startedAt;
      const nextMs = Math.max(asked * everyMs, elapsedMs);
      if (nextMs >= withinMs) throw error;
      await Bun.sleep(nextMs - elapsedMs);
    }
  }
}
