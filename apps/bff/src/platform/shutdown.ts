import type { ConnectionLimiter } from '#bff/platform/connection-limiter';
import type { Logger } from '#bff/platform/logging';
import type { Readiness } from '#bff/platform/readiness';
import type { RuntimeConfig } from '#bff/platform/runtime-config';

export type ShutdownConfig = Pick<RuntimeConfig, 'shutdownDrainDelayMs' | 'shutdownSseSpreadMs' | 'shutdownTimeoutMs'>;

export interface ShutdownDeps {
  logger: Logger;
  readiness: Pick<Readiness, 'markDraining'>;
  server: { stop(closeActiveConnections?: boolean): Promise<void> };
  sseConnections: Pick<ConnectionLimiter, 'closeAll'>;
  stopJobs: ReadonlyArray<() => void>;
  closeConnections: ReadonlyArray<() => Promise<unknown>>;
  closeRedis: () => void;
  sleep: (ms: number) => Promise<unknown>;
  exit: (code: number) => void;
}

/**
 * T056: 정상 종료. 쿠버네티스는 Pod를 내릴 때 SIGTERM을 보내고 terminationGracePeriodSeconds 뒤 SIGKILL한다.
 * 1) /ready를 503으로 바꾸고 drain 지연만큼 기다린다 — 로드밸런서·엔드포인트 목록에서 빠질 시간이다.
 * 2) 새 연결을 멈추고 SSE를 나눠 닫는다(T347). 클라이언트는 다시 붙으며 다른 Pod로 간다(커서가 놓친 변경을 메운다).
 * 3) SSE와 처리 중인 요청이 끝나기를 shutdownTimeoutMs까지 기다린 뒤 주기 작업·브로커·Redis 연결·DB 풀을 닫는다.
 * T181: 의존을 인자로 받아 순서·실패 격리·중복 신호를 테스트로 고정한다. 두 번째 신호부터는 아무것도 하지 않는다.
 */
export function createShutdown(
  { shutdownDrainDelayMs, shutdownSseSpreadMs, shutdownTimeoutMs }: ShutdownConfig,
  deps: ShutdownDeps,
): (signal: string) => Promise<void> {
  let shuttingDown = false;
  return async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    deps.logger.info('shutdown_started', { signal, drainDelayMs: shutdownDrainDelayMs });
    deps.readiness.markDraining();
    if (shutdownDrainDelayMs > 0) await deps.sleep(shutdownDrainDelayMs);
    const stopped = deps.server.stop(false);
    const sseClosing = deps.sseConnections.closeAll({ spreadMs: shutdownSseSpreadMs, sleep: deps.sleep });
    const timedOut = await Promise.race([stopped.then(() => false), deps.sleep(shutdownTimeoutMs).then(() => true)]);
    if (timedOut) await deps.server.stop(true);
    const sseClosed = await sseClosing;
    for (const stopJob of deps.stopJobs) stopJob();
    await Promise.allSettled(deps.closeConnections.map((close) => close()));
    deps.closeRedis();
    deps.logger.info('shutdown_completed', { signal, sseClosed, forced: timedOut });
    deps.exit(0);
  };
}
