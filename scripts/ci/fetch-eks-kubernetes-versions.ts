import { writeFileSync } from 'node:fs';
import { commitErrors, versionsUrl } from './eks-version-support.ts';
import { downloadPinned } from './pinned-download.ts';
import { eksKubernetesVersions } from './pinned-eks-kubernetes-versions.ts';

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [output] = process.argv.slice(2);
if (output === undefined) fail('받은 Amazon EKS 쿠버네티스 버전 문서를 저장할 파일 경로를 인자로 준다');

const [commitError] = commitErrors(eksKubernetesVersions);
if (commitError !== undefined) fail(`scripts/ci/pinned-eks-kubernetes-versions.ts: ${commitError}`);

const url = versionsUrl(eksKubernetesVersions);

const download = await downloadPinned({ url, sha256: eksKubernetesVersions.sha256 });
if ('error' in download) fail(download.error);

writeFileSync(output, download.content);
console.log(`${url}: sha256 ${eksKubernetesVersions.sha256}이 일치하는 ${download.content.length}바이트를 ${output}에 저장했다`);
