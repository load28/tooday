import { commitErrors, versionsUrl } from './eks-version-support.ts';
import { savePinned } from './pinned-download.ts';
import { eksKubernetesVersions } from './pinned-eks-kubernetes-versions.ts';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const [output] = process.argv.slice(2);
if (output === undefined) fail(['받은 Amazon EKS 쿠버네티스 버전 문서를 저장할 파일 경로를 인자로 준다']);

const [commitError] = commitErrors(eksKubernetesVersions);
if (commitError !== undefined) fail([`scripts/ci/pinned-eks-kubernetes-versions.ts: ${commitError}`]);

const saved = await savePinned([{ url: versionsUrl(eksKubernetesVersions), sha256: eksKubernetesVersions.sha256, output }]);
if ('errors' in saved) fail(saved.errors);
for (const message of saved.messages) console.log(message);
