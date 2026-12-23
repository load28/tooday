import { appendFileSync } from 'node:fs';

const ids = new WeakMap<object, number>();
let next = 0;
const idOf = (o: object) => {
  const seen = ids.get(o);
  if (seen !== undefined) return seen;
  ids.set(o, next);
  return next++;
};
const clean = (s: string) => s.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'UUID');
const isPlain = (o: object) => Object.getPrototypeOf(o) === Object.prototype;

function describe(o: any): unknown {
  if (o === null || typeof o !== 'object') return typeof o === 'function' ? 'fn' : o;
  const out: Record<string, unknown> = { cls: o.constructor?.name };
  for (const key of Object.keys(o).sort()) {
    const value = o[key];
    if (typeof value === 'function') out[key] = clean(String(value)).slice(0, 80);
    else if (value === null || typeof value !== 'object') out[key] = typeof value === 'string' ? clean(value) : value;
    else out[key] = { ref: idOf(value), cls: value.constructor?.name, data: isPlain(value) ? describe(value) : undefined };
  }
  return out;
}

export function record(deps: any) {
  if (!process.env.FP) return;
  const line: Record<string, unknown> = {};
  for (const key of Object.keys(deps).sort()) {
    if (deps[key] === undefined) continue;
    // 상태가 없는 읽기 객체와 로거는 번호를 매기지 않는다. 안에 든 저장소의 번호로 견준다
    line[key] = key === 'config' || key === 'taskSync' || key === 'logger' || key === 'accessTokens' || key === 'rateLimiters'
      ? describe(deps[key])
      : { id: idOf(deps[key]), ...(describe(deps[key]) as object) };
  }
  appendFileSync(process.env.FP, `${JSON.stringify(line)}\n`);
}
