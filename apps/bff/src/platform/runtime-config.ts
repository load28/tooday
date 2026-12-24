import { readBooleanFlag, readInteger } from '#bff/platform/env';
import { loadNodeEnv } from '#bff/platform/node-env';
import { SAFE_INTEGER } from '#bff/platform/number-limits';

/**
 * 프로세스 수명 설정(T056) — HTTP 서버·종료·부팅 단계. 요청 처리 설정(BffConfig)과 분리해
 * createApp과 테스트 설정이 이 값을 몰라도 되게 한다. index.ts만 읽는다.
 */
export interface RuntimeConfig {
  /**
   * Bun 서버의 유휴 연결 제한(초). Bun 기본값 10초는 SSE ping 주기(25초)보다 짧아 스트림을 끊고,
   * ALB idle timeout(기본 60초)보다 짧아 keep-alive 연결 재사용 중 502를 낸다. 상한은 Bun 제약 255초.
   */
  idleTimeoutSeconds: number;
  /**
   * SIGTERM을 받은 뒤 새 연결 수락을 멈추기 전까지 기다리는 시간(ms). 그동안 /ready가 503을 돌려
   * 로드밸런서와 엔드포인트 목록에서 빠진다. 프로덕션 기본 5초, 개발 0.
   */
  shutdownDrainDelayMs: number;
  /** 처리 중인 요청을 기다리는 최대 시간(ms). 넘으면 남은 연결을 끊는다. drain과 합해 terminationGracePeriodSeconds보다 짧게 둔다(CI 검사, T209). */
  shutdownTimeoutMs: number;
  shutdownSseSpreadMs: number;
  /**
   * T057: 부팅 때 마이그레이션을 적용할지. 개발 기본 true, 프로덕션 기본 false — 프로덕션은 배포 전 Job(`bun run migrate`)이
   * 한 번만 적용하고, Pod는 빠진 마이그레이션이 있으면 기동을 거부한다.
   */
  migrateOnBoot: boolean;
  /**
   * T065: 예상 Pod 수(보통 HPA 최소값). Redis 장애로 레이트 리밋이 Pod별 메모리 카운트로 대체될 때
   * 한도를 이 수로 나눠 전체 한도가 늘지 않게 한다. 기본 1.
   */
  expectedReplicas: number;
}

const MAX_IDLE_TIMEOUT_SECONDS = 255;
export const DEFAULT_IDLE_TIMEOUT_SECONDS = 75;

export function loadRuntimeConfig(env: Record<string, string | undefined> = process.env): RuntimeConfig {
  const isProduction = loadNodeEnv(env) === 'production';
  const shutdownTimeoutMs = readInteger(env, 'BFF_SHUTDOWN_TIMEOUT_MS', { fallback: 20_000, min: 0, max: SAFE_INTEGER });
  return {
    idleTimeoutSeconds: readInteger(env, 'BFF_IDLE_TIMEOUT_SECONDS', {
      fallback: DEFAULT_IDLE_TIMEOUT_SECONDS,
      min: 1,
      max: { value: MAX_IDLE_TIMEOUT_SECONDS, reason: 'Bun 제약' },
    }),
    shutdownDrainDelayMs: readInteger(env, 'BFF_SHUTDOWN_DRAIN_DELAY_MS', {
      fallback: isProduction ? 5_000 : 0,
      min: 0,
      max: SAFE_INTEGER,
    }),
    shutdownTimeoutMs,
    shutdownSseSpreadMs: readInteger(env, 'BFF_SHUTDOWN_SSE_SPREAD_MS', {
      fallback: isProduction ? Math.min(15_000, shutdownTimeoutMs) : 0,
      min: 0,
      max: { value: shutdownTimeoutMs, reason: 'BFF_SHUTDOWN_TIMEOUT_MS' },
    }),
    migrateOnBoot: readBooleanFlag(env, 'BFF_MIGRATE_ON_BOOT', !isProduction),
    expectedReplicas: readInteger(env, 'BFF_EXPECTED_REPLICAS', { fallback: 1, min: 1, max: SAFE_INTEGER }),
  };
}
