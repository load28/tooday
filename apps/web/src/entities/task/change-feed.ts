import { createAtom, type ReadonlyAtom } from '@tanstack/react-store';
import { AccountChangedError } from '@/entities/task/ports';
import { type Backoff, fullJitterDelayMs } from '@/shared/backoff';

export const RETRY_BACKOFF: Backoff = { baseMs: 3000, capMs: 30_000 };

interface ChangeFeedSource {
  canPull(): boolean;
  subscribe(onSignal: () => void): () => void;
  readPage(): Promise<{ hasMore: boolean }>;
  runPull(readPages: () => Promise<void>): Promise<void>;
}

export function createChangeFeed({ canPull, subscribe, readPage, runPull }: ChangeFeedSource) {
  const error = createAtom<unknown>(null);
  let unsubscribe: (() => void) | undefined;
  let pulling: Promise<void> | undefined;
  let pullAgain = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  async function readPages(): Promise<void> {
    do {
      pullAgain = false;
      const { hasMore } = await readPage();
      if (hasMore) pullAgain = true;
    } while (pullAgain && canPull());
  }

  function clearFailure() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    failures = 0;
    error.set(() => null);
  }

  function pull(): Promise<void> {
    if (!canPull()) return Promise.resolve();
    pullAgain = true;
    pulling ??= runPull(readPages)
      .then(clearFailure)
      .finally(() => {
        pulling = undefined;
      });
    return pulling;
  }

  function retryLater(reason: unknown) {
    if (!canPull()) return;
    error.set(() => reason);
    if (retryTimer || reason instanceof AccountChangedError) return;
    const delayMs = fullJitterDelayMs(failures, RETRY_BACKOFF);
    failures += 1;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      pullOrRetry();
    }, delayMs);
  }

  function pullOrRetry() {
    void pull().catch(retryLater);
  }

  return {
    error: error as ReadonlyAtom<unknown>,
    pull,
    pullOrRetry,
    connect() {
      if (unsubscribe || !canPull()) return;
      unsubscribe = subscribe(pullOrRetry);
      pullOrRetry();
    },
    disconnect() {
      unsubscribe?.();
      unsubscribe = undefined;
      clearFailure();
    },
  };
}
