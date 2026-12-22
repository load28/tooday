import { openApiUrl, tagErrors } from './kubernetes-openapi.ts';
import { savePinned } from './pinned-download.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const [output] = process.argv.slice(2);
if (output === undefined) fail(['받은 쿠버네티스 OpenAPI 문서를 저장할 파일 경로를 인자로 준다']);

const [tagError] = tagErrors(kubernetesOpenApi);
if (tagError !== undefined) fail([`scripts/ci/pinned-kubernetes-openapi.ts: ${tagError}`]);

const saved = await savePinned([{ url: openApiUrl(kubernetesOpenApi), sha256: kubernetesOpenApi.sha256, output }]);
if ('errors' in saved) fail(saved.errors);
for (const message of saved.messages) console.log(message);
