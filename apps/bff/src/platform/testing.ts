import type { LogLevel } from '@tooday/shared';
import type { LogFields, Logger } from '#bff/platform/logging';
import type { JobRunner } from '#bff/platform/periodic-job';

/** 아무것도 찍지 않는 로거 — 로그를 보지 않는 테스트가 필수 logger 인자에 넘긴다. */
export const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };

export function recordingLogger() {
  const lines: { level: LogLevel; message: string; fields?: LogFields }[] = [];
  const record = (level: LogLevel) => (message: string, fields?: LogFields) => void lines.push({ level, message, fields });
  const logger: Logger = { info: record('info'), warn: record('warn'), error: record('error') };
  return { lines, logger };
}

export function runWithoutLock<T>(tool: T): JobRunner<T> {
  return (_name, work) => work(tool);
}

export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the promise to reject, but it resolved');
}

/**
 * 스크립트를 bff 패키지에서 자식 프로세스로 돌려, ms 안에 스스로 끝나면 종료 코드를, 못 끝나면 null을 돌려준다.
 * 열린 연결이 프로세스를 붙잡는지 확인할 때 쓴다. 끝나지 않은 자식은 죽인다.
 */
export async function exitCodeWithin(script: string, ms: number): Promise<number | null> {
  const child = Bun.spawn(['bun', '-e', script], { cwd: `${import.meta.dir}/../..`, stdout: 'ignore', stderr: 'ignore' });
  try {
    return await Promise.race([child.exited, Bun.sleep(ms).then(() => null)]);
  } finally {
    child.kill('SIGKILL');
  }
}
