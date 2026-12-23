import type { Logger } from '#bff/platform/logging';
import { errorMessage, errorStack } from '#bff/platform/logging';

export function exitOnFatalError({ logger, exit }: { logger: Pick<Logger, 'error'>; exit: (code: number) => void }): void {
  const fail = (origin: string, error: unknown) => {
    logger.error('process_fatal_error', { origin, message: errorMessage(error), stack: errorStack(error) });
    exit(1);
  };
  process.on('uncaughtException', (error, origin) => fail(origin, error));
  process.on('unhandledRejection', (reason) => fail('unhandledRejection', reason));
}
