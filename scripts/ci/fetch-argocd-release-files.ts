import { readImageTagFile, releaseFileUrl } from './argocd-components.ts';
import { type ArgoCdReleaseFile, argoCdReleaseFiles } from './pinned-argocd-release-files.ts';
import { savePinned } from './pinned-download.ts';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const [valuesInput, toolVersionsOutput, testedVersionsOutput] = process.argv.slice(2);
if (valuesInput === undefined || toolVersionsOutput === undefined || testedVersionsOutput === undefined) {
  fail(['Argo CD values 파일 경로, 받은 도구 버전 파일을 저장할 경로, 받은 Tested versions 문서를 저장할 경로를 인자로 준다']);
}

const image = readImageTagFile(valuesInput);
if ('error' in image) fail([image.error]);
const { tag } = image.value;
const repinHint = `${valuesInput}의 태그를 바꿨으면 새 태그의 원문을 읽고 scripts/ci/pinned-argocd-release-files.ts의 값을 그 원문에 맞춘다`;

const pinned = (file: ArgoCdReleaseFile, output: string) => ({ url: releaseFileUrl(tag, file), sha256: file.sha256, output });

const saved = await savePinned([
  pinned(argoCdReleaseFiles.toolVersions, toolVersionsOutput),
  pinned(argoCdReleaseFiles.testedKubernetesVersions, testedVersionsOutput),
]);
if ('errors' in saved) fail(saved.errors.map((error) => `${error}. ${repinHint}`));
for (const message of saved.messages) console.log(message);
