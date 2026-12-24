import { ConfigError } from '#bff/platform/config-error';
import type { UpperBound } from '#bff/platform/number-limits';

export type Env = Record<string, string | undefined>;

/** 비어 있지 않은 env 값 — 공백만 있으면 미설정으로 본다. */
export function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * 정수 env — 비어 있으면 기본값, 정수가 아니거나 min보다 작거나 max보다 크면 기동 실패(값은 메시지에 넣지 않는다).
 * 0이 방어를 끄거나 서비스를 깨는 값이면 min이 1이다.
 * (예: Postgres `statement_timeout=0`은 타임아웃 해제, 바디 상한·TTL·풀 크기 0은 모든 요청 실패)
 */
export function readInteger(
  env: Env,
  name: string,
  { fallback, min, max }: { fallback: number; min: number; max: UpperBound },
): number {
  const raw = nonEmpty(env[name]);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new ConfigError(`${name}는 ${min} 이상의 정수여야 한다.`);
  }
  if (value > max.value) throw new ConfigError(`${name}는 ${max.value} 이하여야 한다 (${max.reason}).`);
  return value;
}

/**
 * 불리언 env — 비어 있으면 기본값(생략하면 false), 'true'/'false'만 허용한다.
 * 'yes'·'1' 같은 오타가 조용히 false로 읽혀 방어가 꺼진 채 뜨지 않게 기동을 실패시킨다.
 */
export function readBooleanFlag(env: Env, name: string, fallback = false): boolean {
  const raw = nonEmpty(env[name]);
  if (raw === null) return fallback;
  const flag = raw.toLowerCase();
  if (flag === 'false') return false;
  if (flag === 'true') return true;
  throw new ConfigError(`${name}는 true 또는 false여야 한다.`);
}

export function readSecret(env: Env, name: string): string | null {
  const raw = env[name];
  const value = nonEmpty(raw);
  if (value !== null && value !== raw) {
    throw new ConfigError(`${name}의 앞뒤에 공백·줄바꿈이 있다. 값을 그대로 키로 쓰므로 떼고 다시 넣어야 한다.`);
  }
  return value;
}
