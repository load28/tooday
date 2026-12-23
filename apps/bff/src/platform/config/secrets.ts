import { ConfigError } from '#bff/platform/config-error';
import { type Env, readSecret } from '#bff/platform/env';

export interface SecretsConfig {
  /** 액세스 JWT 서명 시크릿(HS256). 프로덕션에서는 필수. */
  jwtSecret: string;
  /** 이전 서명 키(BFF_JWT_SECRET_PREVIOUS) — 검증에만 쓴다. 없으면 null/생략. */
  jwtSecretPrevious?: string | null;
  /** 이메일 HMAC 시크릿(로그인 한도 키·보안 로그 emailHash). JWT 시크릿과 분리(스펙 v1.5). */
  emailHashSecret: string;
}

const DEV_JWT_SECRET = 'tooday-dev-insecure-jwt-secret-change-me';
/** 개발용 이메일 HMAC 기본값 — 프로덕션에서는 거부한다. */
export const DEV_EMAIL_HASH_SECRET = 'tooday-dev-insecure-email-hash-secret-change-me';
export const MIN_SECRET_BYTES = 32;

function assertStrongSecret(name: string, value: string, devDefault: string): void {
  if (value === devDefault) {
    throw new ConfigError(`${name}에 개발용 기본값을 쓸 수 없다.`);
  }
  if (new TextEncoder().encode(value).byteLength < MIN_SECRET_BYTES) {
    throw new ConfigError(`${name}는 ${MIN_SECRET_BYTES}바이트 이상이어야 한다.`);
  }
}

function loadJwtSecret(env: Env, isProduction: boolean): string {
  const secret = readSecret(env, 'BFF_JWT_SECRET');
  if (!isProduction) return secret ?? DEV_JWT_SECRET;
  if (secret === null) {
    throw new ConfigError('BFF_JWT_SECRET는 프로덕션에서 필수다 (액세스 토큰 서명 키).');
  }
  assertStrongSecret('BFF_JWT_SECRET', secret, DEV_JWT_SECRET);
  return secret;
}

/**
 * BFF_JWT_SECRET_PREVIOUS 읽기 — 프로덕션 규칙은 현재 키와 같다(32바이트 이상, dev 기본값 금지).
 * 값은 메시지에 넣지 않는다. 현재 키와 같으면 기동 실패(v1.6).
 */
function readPreviousJwtSecret(env: Env, isProduction: boolean, currentSecret: string): string | null {
  const previous = readSecret(env, 'BFF_JWT_SECRET_PREVIOUS');
  if (previous === null) return null;
  if (previous === currentSecret) {
    throw new ConfigError('BFF_JWT_SECRET_PREVIOUS가 BFF_JWT_SECRET와 같다. 회전하려면 서로 다른 키여야 한다.');
  }
  if (isProduction) assertStrongSecret('BFF_JWT_SECRET_PREVIOUS', previous, DEV_JWT_SECRET);
  return previous;
}

function loadEmailHashSecret(env: Env, isProduction: boolean): string {
  const secret = readSecret(env, 'BFF_EMAIL_HASH_SECRET');
  if (!isProduction) return secret ?? DEV_EMAIL_HASH_SECRET;
  if (secret === null) {
    throw new ConfigError('BFF_EMAIL_HASH_SECRET는 프로덕션에서 필수다.');
  }
  assertStrongSecret('BFF_EMAIL_HASH_SECRET', secret, DEV_EMAIL_HASH_SECRET);
  return secret;
}

export function loadSecretsConfig(env: Env, isProduction: boolean): SecretsConfig {
  const jwtSecret = loadJwtSecret(env, isProduction);
  return {
    jwtSecret,
    jwtSecretPrevious: readPreviousJwtSecret(env, isProduction, jwtSecret),
    emailHashSecret: loadEmailHashSecret(env, isProduction),
  };
}
