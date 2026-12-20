import { readFileSync } from 'node:fs';
import { openApiSource } from './kubernetes-openapi.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';
import { fields } from './rendered-manifest.ts';
import { readConfigInspect } from './terraform-config-inspect.ts';

const variableName = 'kubernetes_version';
const { kubernetesVersion } = kubernetesOpenApi;
const source = openApiSource(kubernetesOpenApi);

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [input] = process.argv.slice(2);
if (input === undefined) fail('terraform-config-inspect --json 출력 파일 경로를 인자로 준다');

const config = readConfigInspect(readFileSync(input, 'utf8'));
if ('error' in config) fail(`${input}: ${config.error}`);

const { variables } = config.module;
if (variables === undefined) fail(`${input}: variables가 없다 — terraform-config-inspect 출력 형식이 바뀌었다`);

const declared = fields(variables);
if (declared === undefined) fail(`${input}: variables가 객체가 아니다: ${JSON.stringify(variables)}`);

const variable = declared[variableName];
if (variable === undefined) fail(`${input}: variable "${variableName}"이 없다`);

const definition = fields(variable);
if (definition === undefined) fail(`${input}: variable "${variableName}"이 객체가 아니다: ${JSON.stringify(variable)}`);

const { default: value } = definition;
if (value !== kubernetesVersion) {
  fail(
    `${input}: variable "${variableName}"의 기본값이 정확히 ${JSON.stringify(kubernetesVersion)}이어야 한다(지금: ${value === undefined ? '없음' : JSON.stringify(value)}) — ` +
      `렌더한 파드 템플릿의 키를 검사하는 스키마(scripts/ci/pinned-kubernetes-openapi.ts, ${source})가 이 버전의 것이다. 버전을 바꾸면 그 파일의 tag·sha256도 그 버전의 원문으로 함께 바꾼다`,
  );
}

console.log(
  `variable "${variableName}"의 기본값 ${JSON.stringify(value)}이 파드 템플릿 키 스키마의 쿠버네티스 버전과 같다(${source})`,
);
