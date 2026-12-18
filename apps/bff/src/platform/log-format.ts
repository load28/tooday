import { ConfigError } from '#bff/platform/config-error';
import type { LogFormat } from '#bff/platform/logging';
import { isProductionLike } from '#bff/platform/node-env';

const LOG_FORMATS: readonly LogFormat[] = ['json', 'pretty'];

export const LOG_FORMAT_INVALID =
  'BFF_LOG_FORMAT은 json·pretty 중 하나와 정확히 같아야 한다(미설정은 프로덕션 json, 그 밖 pretty). 앞뒤 공백이나 대소문자가 다른 값도 거부한다.';

export function readLogFormat(env: Record<string, string | undefined>): LogFormat | null {
  const raw = env.BFF_LOG_FORMAT;
  if (raw === undefined) return isProductionLike(env) ? 'json' : 'pretty';
  return LOG_FORMATS.find((value) => value === raw) ?? null;
}

export function loadLogFormat(env: Record<string, string | undefined>): LogFormat {
  const format = readLogFormat(env);
  if (format === null) throw new ConfigError(LOG_FORMAT_INVALID);
  return format;
}
