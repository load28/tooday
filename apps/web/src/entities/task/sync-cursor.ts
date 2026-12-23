export interface PulledPage {
  cursor: number;
  hasMore: boolean;
}

export function createSyncCursor(initial: number | null) {
  let cursor = initial;
  let earliestInstalled = Number.POSITIVE_INFINITY;

  return {
    current: (): number | null => cursor,
    installed(seq: number): boolean {
      const rewinds = cursor !== null && seq < cursor;
      cursor = Math.min(cursor ?? seq, seq);
      earliestInstalled = Math.min(earliestInstalled, seq);
      return rewinds;
    },
    async advance(pull: (from: number) => Promise<PulledPage>): Promise<{ hasMore: boolean }> {
      earliestInstalled = Number.POSITIVE_INFINITY;
      const pulled = await pull(cursor ?? 0);
      cursor = Math.min(pulled.cursor, earliestInstalled);
      return { hasMore: pulled.hasMore || cursor < pulled.cursor };
    },
  };
}
