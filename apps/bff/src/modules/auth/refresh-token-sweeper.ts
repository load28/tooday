import type { RefreshTokenStore } from '#bff/modules/auth/ports';
import { type BatchLimits, deleteInBatches, hasDeleted } from '#bff/platform/delete-in-batches';
import type { Logger } from '#bff/platform/logging';
import { type JobRunner, type PeriodicJob, startPeriodicJob } from '#bff/platform/periodic-job';

const DEFAULT_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export type ExpiredTokenCleaner = Pick<RefreshTokenStore, 'deleteExpired'>;

export interface StartRefreshTokenSweepOptions {
  logger: Logger;
  intervalMs?: number;
  limits?: BatchLimits;
  /** T059: 실행 래퍼 — 배포 환경은 DB advisory lock으로 한 Pod에서만 돌린다. */
  runJob: JobRunner<ExpiredTokenCleaner>;
}

/**
 * 만료(idle/absolute) 리프레시 토큰을 주기적으로 청소한다(부팅 시 1회 + 인터벌).
 * 조회 경로에 안 걸리는 만료 행이 저장소에 누적되지 않게 한다. `deleteExpired` 포트만
 * 쓰므로 어떤 어댑터에도 무관하다 — 필요 여부는 호출부(expiredTokensOn)가 판단한다.
 * 주기 작업을 반환한다.
 */
export function startRefreshTokenSweep({
  logger,
  intervalMs = DEFAULT_SWEEP_INTERVAL_MS,
  limits,
  runJob,
}: StartRefreshTokenSweepOptions): PeriodicJob {
  return startPeriodicJob({
    name: 'refresh-token-sweep',
    intervalMs,
    logger,
    failureEvent: 'refresh_token_sweep_failed',
    runJob,
    work: async (tokens) => {
      const { deleted, finished } = await deleteInBatches(
        async (limit) => ({ deleted: await tokens.deleteExpired(limit) }),
        limits,
      );
      if (!finished) logger.info('refresh_token_sweep_unfinished', deleted);
      else if (hasDeleted(deleted)) logger.info('refresh_tokens_swept', deleted);
    },
  });
}
