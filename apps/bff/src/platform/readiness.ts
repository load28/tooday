import { errorFields, type Logger } from '#bff/platform/logging';

/**
 * 준비 상태(T056) — 쿠버네티스 readinessProbe와 로드밸런서 헬스체크가 보는 `/ready`의 판단.
 *
 * - `/health`(liveness)는 프로세스가 살아 있는지만 본다. 의존성 장애로 재시작시키지 않는다.
 * - `/ready`는 종료 중(draining)이거나 필수 의존성(DB)에 닿지 못하면 503이다. 트래픽만 다른 Pod로 돌린다.
 * - Redis는 장애 대체 경로(메모리 한도·DB 세션 등)가 있어 준비 판단에 넣지 않는다. 넣으면 Redis 장애 하나가
 *   모든 Pod를 동시에 빼 전면 장애가 된다. 상태는 응답 본문에만 싣는다.
 */
export interface ReadinessCheck {
  name: string;
  /** 필수면 실패 시 준비 안 됨. 선택이면 본문에만 표시한다. */
  required: boolean;
  run(signal: AbortSignal): Promise<void>;
}

export interface ReadinessReport {
  ready: boolean;
  draining: boolean;
  checks: Record<string, 'ok' | 'fail'>;
}

export interface Readiness {
  markDraining(): void;
  readonly draining: boolean;
  check(): Promise<ReadinessReport>;
}

export const DEFAULT_READINESS_TIMEOUT_MS = 2_000;

function createOutageLog(logger: Logger, check: string) {
  let outage: { startedAt: number; loggedReasons: Set<string> } | null = null;
  return {
    failed(error: unknown): void {
      outage ??= { startedAt: performance.now(), loggedReasons: new Set() };
      const failure = errorFields(error);
      const reason = failure.code ?? failure.message;
      if (outage.loggedReasons.has(reason)) return;
      outage.loggedReasons.add(reason);
      logger.warn('readiness_check_failed', { check, ...failure });
    },
    passed(): void {
      if (!outage) return;
      logger.info('readiness_check_recovered', { check, failedForMs: Math.round(performance.now() - outage.startedAt) });
      outage = null;
    },
  };
}

function shareInFlight<T>(run: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return () => {
    inFlight ??= run().finally(() => {
      inFlight = null;
    });
    return inFlight;
  };
}

export function createReadiness(
  checks: ReadinessCheck[],
  { logger, timeoutMs = DEFAULT_READINESS_TIMEOUT_MS }: { logger: Logger; timeoutMs?: number },
): Readiness {
  let draining = false;
  const probe = async (item: ReadinessCheck, outageLog: ReturnType<typeof createOutageLog>) => {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      await Promise.race([
        item.run(signal),
        new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
      ]);
      outageLog.passed();
      return 'ok' as const;
    } catch (error) {
      if (!draining) outageLog.failed(error);
      return 'fail' as const;
    }
  };
  const watched = checks.map((item) => {
    const outageLog = createOutageLog(logger, item.name);
    return { item, status: shareInFlight(() => probe(item, outageLog)) };
  });
  return {
    markDraining() {
      draining = true;
    },
    get draining() {
      return draining;
    },
    async check() {
      if (draining) return { ready: false, draining, checks: {} };
      const results = await Promise.all(watched.map(async ({ item, status }) => [item, await status()] as const));
      return {
        ready: results.every(([item, status]) => status === 'ok' || !item.required),
        draining,
        checks: Object.fromEntries(results.map(([item, status]) => [item.name, status])),
      };
    },
  };
}
