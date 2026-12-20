import { type Fields, fields } from './rendered-manifest.ts';

export const readConfigInspect = (text: string): { module: Fields } | { error: string } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { error: `JSON으로 읽을 수 없다: ${(error as Error).message}` };
  }
  const module = fields(parsed);
  if (module === undefined) {
    return { error: `최상위가 객체가 아니다: ${JSON.stringify(parsed)}` };
  }
  return { module };
};
