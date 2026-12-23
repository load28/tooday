import { BoundedSemaphore, SemaphoreRejectedError } from '#bff/platform/bounded-semaphore';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

export interface UserTurnsOptions {
  concurrency: number;
  maxWaitMs: number;
}

export interface UserTurns {
  run<T>(userId: string, work: () => Promise<T>, signal?: AbortSignal): Promise<T>;
  readonly userCount: number;
}

export function createUserTurns({ concurrency, maxWaitMs }: UserTurnsOptions): UserTurns {
  const turns = new Map<string, BoundedSemaphore>();
  return {
    run: async (userId, work, signal) => {
      const turn = turns.get(userId) ?? new BoundedSemaphore({ concurrency, queueLimit: Number.POSITIVE_INFINITY, maxWaitMs });
      turns.set(userId, turn);
      try {
        return await turn.run(work, signal);
      } catch (error) {
        if (error instanceof SemaphoreRejectedError) throw new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY);
        throw error;
      } finally {
        if (turns.get(userId) === turn && turn.activeCount === 0) turns.delete(userId);
      }
    },
    get userCount() {
      return turns.size;
    },
  };
}
