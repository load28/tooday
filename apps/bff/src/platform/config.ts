import { type DatabaseConfig, databaseUrlRequiresTls, loadDatabaseConfig } from '#bff/platform/config/database';
import { type HttpConfig, loadHttpConfig } from '#bff/platform/config/http';
import { type LimitsConfig, loadLimitsConfig } from '#bff/platform/config/limits';
import { loadRedisConfig, type RedisConfig, redisUrlUsesTls } from '#bff/platform/config/redis';
import { loadSecretsConfig, type SecretsConfig } from '#bff/platform/config/secrets';
import { loadSessionConfig, type SessionConfig } from '#bff/platform/config/session';
import { ConfigError } from '#bff/platform/config-error';
import { type Env, readBooleanFlag } from '#bff/platform/env';
import { loadLogFormat } from '#bff/platform/log-format';
import type { LogFormat } from '#bff/platform/logging';
import { loadNodeEnv } from '#bff/platform/node-env';

export interface BffConfig extends HttpConfig, DatabaseConfig, RedisConfig, SecretsConfig, SessionConfig, LimitsConfig {
  /** 실행 환경이 production(platform/node-env.ts 규칙). HSTS 등 프로덕션 전용 방어를 켠다. */
  isProduction: boolean;
  logFormat: LogFormat;
  /** 요청 로거를 붙일지 — 테스트에서는 로그 소음을 없애려 끈다. */
  logRequests: boolean;
}

function assertBackendsUseTls({ databaseUrl, redisUrl }: DatabaseConfig & RedisConfig): void {
  if (!databaseUrlRequiresTls(databaseUrl)) {
    throw new ConfigError('BFF_REQUIRE_TLS_BACKENDS=true인데 DATABASE_URL에 sslmode=require|verify-ca|verify-full이 없다.');
  }
  if (redisUrl !== null && !redisUrlUsesTls(redisUrl)) {
    throw new ConfigError('BFF_REQUIRE_TLS_BACKENDS=true인데 REDIS_URL이 rediss://가 아니다.');
  }
}

export function loadConfig(env: Env = process.env): BffConfig {
  const nodeEnv = loadNodeEnv(env);
  const isProduction = nodeEnv === 'production';
  const config: BffConfig = {
    isProduction,
    logFormat: loadLogFormat(env),
    logRequests: nodeEnv !== 'test',
    ...loadDatabaseConfig(env),
    ...loadHttpConfig(env, isProduction),
    ...loadRedisConfig(env, isProduction),
    ...loadSecretsConfig(env, isProduction),
    ...loadSessionConfig(env, isProduction),
    ...loadLimitsConfig(env),
  };
  // T052 B: 전송 암호화 — 기본은 경고(사설망 배포 허용), BFF_REQUIRE_TLS_BACKENDS=true면 기동 실패.
  if (isProduction && readBooleanFlag(env, 'BFF_REQUIRE_TLS_BACKENDS')) assertBackendsUseTls(config);
  return config;
}

export interface ConfigWarning {
  code: 'TRUSTED_PROXY_HOPS_ZERO' | 'RATE_LIMIT_IN_MEMORY' | 'DATABASE_TLS_DISABLED' | 'REDIS_TLS_DISABLED';
  message: string;
}

/**
 * 프로덕션 배포 실수를 기동 로그(`config_warning`)로 알린다 — 여기 걸리는 설정은 기동은 한다.
 * 기동을 막아야 하는 설정(프록시 홉·Redis 미설정, TLS 강제 위반)은 loadConfig가 먼저 ConfigError로 거부한다.
 */
export function productionConfigWarnings(
  config: Pick<BffConfig, 'isProduction' | 'trustedProxyHops' | 'redisUrl' | 'databaseUrl'>,
): ConfigWarning[] {
  if (!config.isProduction) return [];
  const warnings: ConfigWarning[] = [];
  if (config.trustedProxyHops === 0) {
    warnings.push({
      code: 'TRUSTED_PROXY_HOPS_ZERO',
      message:
        'BFF_TRUSTED_PROXY_HOPS=0 — 클라이언트 IP를 소켓 주소로 판단한다. 로드밸런서·리버스 프록시 뒤라면 모든 사용자가 같은 IP(프록시 IP)로 묶여 IP 기준 레이트 리밋(로그인·가입·리프레시·익명)에 함께 걸린다. 프록시 단 수만큼 설정할 것.',
    });
  }
  const { redisUrl, databaseUrl } = config;
  if (redisUrl === null) {
    warnings.push({
      code: 'RATE_LIMIT_IN_MEMORY',
      message:
        'REDIS_URL 미설정(BFF_SINGLE_INSTANCE=true) — 레이트 리밋을 인스턴스 메모리에서 센다. 인스턴스를 2개 이상으로 늘리면 실효 한도가 N배가 되므로 그 전에 REDIS_URL을 설정할 것.',
    });
  } else if (!redisUrlUsesTls(redisUrl)) {
    warnings.push({
      code: 'REDIS_TLS_DISABLED',
      message:
        'REDIS_URL이 rediss://가 아니다 — 리프레시 세션·레이트 리밋 데이터가 평문으로 오간다. 사설망이 아니면 TLS를 켜고, 강제하려면 BFF_REQUIRE_TLS_BACKENDS=true.',
    });
  }
  if (!databaseUrlRequiresTls(databaseUrl)) {
    warnings.push({
      code: 'DATABASE_TLS_DISABLED',
      message:
        'DATABASE_URL에 sslmode=require|verify-ca|verify-full이 없다 — DB 연결이 평문일 수 있다. 사설망이 아니면 TLS를 켜고, 강제하려면 BFF_REQUIRE_TLS_BACKENDS=true.',
    });
  }
  return warnings;
}
