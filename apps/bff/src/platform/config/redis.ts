import { ConfigError } from '#bff/platform/config-error';
import { type Env, nonEmpty, readBooleanFlag } from '#bff/platform/env';

export interface RedisConfig {
  /** Redis 연결 문자열. 설정 시 리프레시 토큰 저장소로 Redis를 쓴다(미설정이면 DB 테이블). */
  redisUrl: string | null;
}

/** `REDIS_URL`이 TLS(`rediss://`)인지. */
export function redisUrlUsesTls(url: string): boolean {
  try {
    return new URL(url).protocol === 'rediss:';
  } catch {
    return false;
  }
}

export function loadRedisConfig(env: Env, isProduction: boolean): RedisConfig {
  const redisUrl = nonEmpty(env.REDIS_URL);
  // T052 B: Redis 없이 여러 인스턴스가 뜨면 모든 한도가 인스턴스 수만큼 늘어난다.
  if (isProduction && redisUrl === null && !readBooleanFlag(env, 'BFF_SINGLE_INSTANCE')) {
    throw new ConfigError(
      'REDIS_URL은 프로덕션에서 필수다 (인스턴스 간 레이트 리밋·세션 공유). 단일 인스턴스 배포만 BFF_SINGLE_INSTANCE=true로 예외를 명시한다.',
    );
  }
  return { redisUrl };
}
