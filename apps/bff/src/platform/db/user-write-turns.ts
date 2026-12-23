import { BoundedSemaphore, SemaphoreRejectedError } from '#bff/platform/bounded-semaphore';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

export interface UserWriteTurns {
  run<T>(userId: string, write: () => Promise<T>): Promise<T>;
  readonly userCount: number;
}

export function createUserWriteTurns({ maxWaitMs }: { maxWaitMs: number }): UserWriteTurns {
  const turns = new Map<string, BoundedSemaphore>();
  return {
    run: async (userId, write) => {
      const turn = turns.get(userId) ?? new BoundedSemaphore({ concurrency: 1, queueLimit: Number.POSITIVE_INFINITY, maxWaitMs });
      turns.set(userId, turn);
      try {
        return await turn.run(write);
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
