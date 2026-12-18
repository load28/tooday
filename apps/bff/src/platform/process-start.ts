import { exitOnFatalError } from '#bff/platform/fatal-errors';
import { loadLogFormat, readLogFormat } from '#bff/platform/log-format';
import { createLogger, type Logger } from '#bff/platform/logging';

export function startProcessLogger(env: Record<string, string | undefined> = process.env): Logger {
  const logger = createLogger(readLogFormat(env) ?? 'json');
  exitOnFatalError({ logger, exit: (code) => process.exit(code) });
  loadLogFormat(env);
  return logger;
}
