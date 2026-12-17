import { ConfigError } from '#bff/platform/config-error';

export type NodeEnv = 'production' | 'development' | 'test';

const NODE_ENVS: readonly NodeEnv[] = ['production', 'development', 'test'];

export const NODE_ENV_INVALID =
  'NODE_ENV는 production·development·test 중 하나와 정확히 같아야 한다(미설정은 development). 앞뒤 공백이나 대소문자가 다른 값도 거부한다.';

export function readNodeEnv(env: Record<string, string | undefined>): NodeEnv | null {
  const raw = env.NODE_ENV;
  if (raw === undefined) return 'development';
  return NODE_ENVS.find((value) => value === raw) ?? null;
}

export function loadNodeEnv(env: Record<string, string | undefined>): NodeEnv {
  const nodeEnv = readNodeEnv(env);
  if (nodeEnv === null) throw new ConfigError(NODE_ENV_INVALID);
  return nodeEnv;
}

export function isProductionLike(env: Record<string, string | undefined>): boolean {
  return (readNodeEnv(env) ?? 'production') === 'production';
}
