import { writeFileSync } from 'node:fs';
import { openApiUrl, tagErrors } from './kubernetes-openapi.ts';
import { downloadPinned } from './pinned-download.ts';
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

const download = await downloadPinned({ url, sha256: kubernetesOpenApi.sha256 });
if ('error' in download) fail(download.error);

writeFileSync(output, download.content);
console.log(`${url}: sha256 ${kubernetesOpenApi.sha256}이 일치하는 ${download.content.length}바이트를 ${output}에 저장했다`);
