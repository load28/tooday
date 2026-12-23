import { errorMessage, type Logger } from '#bff/platform/logging';

export type JobRunner<T> = (name: string, work: (tool: T) => Promise<void>, stopping: AbortSignal) => Promise<void>;

export interface PeriodicJobOptions<T> {
  name: string;
  intervalMs: number;
  work: (tool: T) => Promise<void>;
  logger: Logger;
  failureEvent: string;
  runJob: JobRunner<T>;
}

export interface PeriodicJob {
  runNow(): Promise<void>;
  stop(): void;
}

export function startPeriodicJob<T>({
  name,
  intervalMs,
  work,
  logger,
  failureEvent,
  runJob,
}: PeriodicJobOptions<T>): PeriodicJob {
  const stopping = new AbortController();
  let running: Promise<void> | undefined;
  const attempt = async (): Promise<void> => {
    try {
      await runJob(name, work, stopping.signal);
    } catch (error) {
      logger.error(failureEvent, { message: errorMessage(error) });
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
  const stop = (): void => {
    clearInterval(timer);
    stopping.abort(new Error('job stopped before it finished'));
  };
  return { runNow, stop };
}
