import { ConfigError } from '#bff/platform/config-error';
import { type Env, nonEmpty, readInteger } from '#bff/platform/env';
import { REQUEST_BODY_BYTES, SAFE_INTEGER, TCP_PORT } from '#bff/platform/number-limits';

export interface HttpConfig {
  port: number;
  allowedOrigins: string[];
  /** 클라이언트 IP 판별에 믿을 프록시 홉 수. 0이면 소켓 주소, N>0이면 X-Forwarded-For 오른쪽에서 N번째 값. */
  trustedProxyHops: number;
  /** 요청 바디 상한(바이트). 넘으면 413. */
  bodyLimitBytes: number;
}

const DEFAULT_BODY_LIMIT_BYTES = 100 * 1024;

/** `https://app.example.com`처럼 스킴+호스트(+포트)만 있는지 — CORS·Origin 비교는 정확한 문자열 일치라서. */
function isBareOrigin(value: string): boolean {
  try {
    return new URL(value).origin === value;
  } catch {
    return false;
  }
}

function assertProductionOrigins(allowedOrigins: string[]): void {
  if (allowedOrigins.length === 0) {
    throw new ConfigError('BFF_ALLOWED_ORIGINS는 프로덕션에서 비어 있을 수 없다.');
  }
  for (const origin of allowedOrigins) {
    if (origin.includes('*')) {
      throw new ConfigError('BFF_ALLOWED_ORIGINS에 와일드카드(*)를 쓸 수 없다.');
    }
    if (!origin.startsWith('https://') || !isBareOrigin(origin)) {
      throw new ConfigError('BFF_ALLOWED_ORIGINS의 모든 항목은 경로 없는 https:// origin이어야 한다.');
    }
  }
}

function assertProxyHopsDeclared(env: Env): void {
  // T052 B: 프록시 홉 미설정을 0으로 넘겨짚으면 LB 뒤에서 모든 사용자가 LB IP 하나로 묶여
  // IP 한도를 나눠 쓴다(한 사람이 전체 로그인을 막을 수 있다). 직접 노출 배포는 0을 명시한다.
  if (nonEmpty(env.BFF_TRUSTED_PROXY_HOPS) === null) {
    throw new ConfigError('BFF_TRUSTED_PROXY_HOPS는 프로덕션에서 필수다 (프록시·LB 뒤면 그 단 수, 직접 노출이면 0을 명시한다).');
  }
}

export function loadHttpConfig(env: Env, isProduction: boolean): HttpConfig {
  const allowedOrigins = (env.BFF_ALLOWED_ORIGINS ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (isProduction) {
    assertProxyHopsDeclared(env);
    assertProductionOrigins(allowedOrigins);
  }
  return {
    port: readInteger(env, 'BFF_PORT', { fallback: 3002, min: 0, max: TCP_PORT }),
    allowedOrigins,
    trustedProxyHops: readInteger(env, 'BFF_TRUSTED_PROXY_HOPS', { fallback: 0, min: 0, max: SAFE_INTEGER }),
    bodyLimitBytes: readInteger(env, 'BFF_BODY_LIMIT_BYTES', {
      fallback: DEFAULT_BODY_LIMIT_BYTES,
      min: 1,
      max: REQUEST_BODY_BYTES,
    }),
  };
}
