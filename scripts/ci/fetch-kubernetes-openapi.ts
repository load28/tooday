import { writeFileSync } from 'node:fs';
import { digestError, openApiUrl, tagErrors } from './kubernetes-openapi.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [output] = process.argv.slice(2);
if (output === undefined) fail('받은 쿠버네티스 OpenAPI 문서를 저장할 파일 경로를 인자로 준다');

const [tagError] = tagErrors(kubernetesOpenApi);
if (tagError !== undefined) fail(`scripts/ci/pinned-kubernetes-openapi.ts: ${tagError}`);

const url = openApiUrl(kubernetesOpenApi);

const response = await fetch(url).catch((error: Error) => fail(`${url}: 받을 수 없다: ${error.message}`));
if (!response.ok) fail(`${url}: HTTP ${response.status}로 받지 못했다`);

const content = new Uint8Array(await response.arrayBuffer());
const error = digestError(kubernetesOpenApi.sha256, content);
if (error !== undefined) fail(`${url}: ${error} — 고정한 원문과 다른 파일은 쓰지 않는다`);

writeFileSync(output, content);
console.log(`${url}: sha256 ${kubernetesOpenApi.sha256}이 일치하는 ${content.length}바이트를 ${output}에 저장했다`);
