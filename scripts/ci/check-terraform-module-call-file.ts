import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fields } from './rendered-manifest.ts';
import { readConfigInspect } from './terraform-config-inspect.ts';

const moduleCallFile = 'main.tf';

const callError = (name: string, value: unknown): string | undefined => {
  const call = fields(value);
  if (call === undefined) return `module "${name}": 호출이 객체가 아니다: ${JSON.stringify(value)}`;
  const pos = fields(call.pos);
  if (pos === undefined) return `module "${name}": pos가 객체가 아니다: ${JSON.stringify(call.pos)}`;
  const { filename, line } = pos;
  if (typeof filename !== 'string') {
    return `module "${name}": pos.filename이 문자열이 아니다: ${JSON.stringify(filename)}`;
  }
  if (posix.basename(filename) === moduleCallFile) return undefined;
  return `module "${name}"이 ${filename}:${line}에 있다 — 표준 모듈 구조는 중첩 모듈 호출을 ${moduleCallFile}에 둔다`;
};

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [input] = process.argv.slice(2);
if (input === undefined) fail('terraform-config-inspect --json 출력 파일 경로를 인자로 준다');

const config = readConfigInspect(readFileSync(input, 'utf8'));
if ('error' in config) fail(`${input}: ${config.error}`);

const { module_calls: moduleCalls } = config.module;
if (moduleCalls === undefined) fail(`${input}: module_calls가 없다 — terraform-config-inspect 출력 형식이 바뀌었다`);

const calls = fields(moduleCalls);
if (calls === undefined) fail(`${input}: module_calls가 객체가 아니다: ${JSON.stringify(moduleCalls)}`);

const errors = Object.entries(calls)
  .map(([name, call]) => callError(name, call))
  .filter((error) => error !== undefined);
if (errors.length > 0) {
  for (const error of errors) console.log(`::error::${input}: ${error}`);
  process.exit(1);
}

console.log(`중첩 모듈 호출 ${Object.keys(calls).length}개가 모두 ${moduleCallFile}에 있다`);
