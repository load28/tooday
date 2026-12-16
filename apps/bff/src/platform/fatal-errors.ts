import type { Logger } from '#bff/platform/logging';
import { errorMessage } from '#bff/platform/logging';

function stackOf(error: unknown): string | undefined {
  try {
    return error instanceof Error ? error.stack : undefined;
  } catch {
    return undefined;
  }
}

export function exitOnFatalError({ logger, exit }: { logger: Pick<Logger, 'error'>; exit: (code: number) => void }): void {
  const fail = (origin: string, error: unknown) => {
    logger.error('process_fatal_error', { origin, message: errorMessage(error), stack: stackOf(error) });
    exit(1);
  };
  process.on('uncaughtException', (error, origin) => fail(origin, error));
  process.on('unhandledRejection', (reason) => fail('unhandledRejection', reason));
}
