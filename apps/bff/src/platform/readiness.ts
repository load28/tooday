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

export function createReadiness(checks: ReadinessCheck[], timeoutMs = DEFAULT_READINESS_TIMEOUT_MS): Readiness {
  let draining = false;
  return {
    markDraining() {
      draining = true;
    },
    get draining() {
      return draining;
    },
    async check() {
      if (draining) return { ready: false, draining, checks: {} };
      const results = await Promise.all(
        checks.map(async (item) => {
          const signal = AbortSignal.timeout(timeoutMs);
          try {
            await Promise.race([
              item.run(signal),
              new Promise<never>((_, reject) => {
                signal.addEventListener('abort', () => reject(signal.reason), { once: true });
              }),
            ]);
            return [item, 'ok'] as const;
          } catch {
            return [item, 'fail'] as const;
          }
        }),
      );
      return {
        ready: results.every(([item, status]) => status === 'ok' || !item.required),
        draining,
        checks: Object.fromEntries(results.map(([item, status]) => [item.name, status])),
      };
    },
  };
}
