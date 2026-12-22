import { readFileSync } from 'node:fs';
import { kubernetesResult, kustomizeResult, readImageTagFile, releaseFileSource } from './argocd-components.ts';
import { argoCdReleaseFiles } from './pinned-argocd-release-files.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const [valuesInput, toolVersionsInput, testedVersionsInput, rendererVersion] = process.argv.slice(2);
if (
  valuesInput === undefined ||
  toolVersionsInput === undefined ||
  testedVersionsInput === undefined ||
  rendererVersion === undefined
) {
  fail([
    'Argo CD values 파일 경로, 받은 도구 버전 파일 경로, 받은 Tested versions 문서 경로, kustomize version 출력을 인자로 준다',
  ]);
}

const image = readImageTagFile(valuesInput);
if ('error' in image) fail([image.error]);
const { tag, minor } = image.value;

const results = [
  kustomizeResult(
    readFileSync(toolVersionsInput, 'utf8'),
    releaseFileSource(tag, argoCdReleaseFiles.toolVersions),
    rendererVersion,
  ),
  kubernetesResult(
    readFileSync(testedVersionsInput, 'utf8'),
    releaseFileSource(tag, argoCdReleaseFiles.testedKubernetesVersions),
    minor,
    kubernetesOpenApi.kubernetesVersion,
  ),
];

const errors = results.flatMap((result) => ('error' in result ? [result.error] : []));
if (errors.length > 0) fail(errors);

for (const result of results) if ('pass' in result) console.log(result.pass);
