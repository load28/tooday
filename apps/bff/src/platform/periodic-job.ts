import type { Logger } from '#bff/platform/logging';

export type JobRunner = (name: string, work: () => Promise<void>) => Promise<void>;

export interface PeriodicJobOptions {
  name: string;
  intervalMs: number;
  work: () => Promise<void>;
  logger: Logger;
  failureEvent: string;
  runJob?: JobRunner;
}

export interface PeriodicJob {
  runNow(): Promise<void>;
  stop(): void;
}

export function startPeriodicJob({
  name,
  intervalMs,
  work,
  logger,
  failureEvent,
  runJob = (_name, job) => job(),
}: PeriodicJobOptions): PeriodicJob {
  let running: Promise<void> | undefined;
  const attempt = async (): Promise<void> => {
    try {
      await runJob(name, work);
    } catch (error) {
      logger.error(failureEvent, { message: error instanceof Error ? error.message : String(error) });
    }
  };
  const runNow = (): Promise<void> => {
    running ??= attempt().finally(() => {
      running = undefined;
    });
    return running;
  };
  void runNow();
  const timer = setInterval(() => void runNow(), intervalMs);
  return { runNow, stop: () => clearInterval(timer) };
}
