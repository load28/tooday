import { readdirSync } from 'node:fs';
import { type Fields, fields, readResources } from './rendered-manifest.ts';

const allowedSpecKeys: readonly string[] = ['project', 'destination', 'source', 'syncPolicy', 'ignoreDifferences'];
const allowedSourceKeys: readonly string[] = ['repoURL', 'targetRevision', 'path'];
const overrideFilePrefix = '.argocd-source';
const widen = '검사를 넓히는 변경이 먼저 필요하다';

const [applicationFile, overlay] = process.argv.slice(2);
if (applicationFile === undefined || overlay === undefined) {
  console.log('::error::Argo CD Application 파일과 CI가 렌더하는 오버레이 경로를 인자로 준다');
  process.exit(1);
}

const unexpectedKeys = (value: Fields, allowed: readonly string[]): string[] =>
  Object.keys(value).filter((key) => !allowed.includes(key));

const sourceErrors = (source: Fields): string[] => [
  ...unexpectedKeys(source, allowedSourceKeys).map(
    (key) =>
      `spec.source.${key}가 있다 — 허용하는 키는 ${allowedSourceKeys.join(', ')}뿐이다. ` +
      `그 밖의 키는 Argo CD 렌더를 CI 렌더(옵션 없는 kustomize build)와 다르게 만들 수 있다. ${widen}`,
  ),
  ...allowedSourceKeys
    .filter((key) => typeof source[key] !== 'string')
    .map((key) => `spec.source.${key}가 문자열로 있어야 한다`),
  ...(typeof source.path === 'string' && source.path !== overlay
    ? [`spec.source.path가 CI가 렌더하는 경로 ${overlay}와 정확히 같아야 한다(지금: ${source.path})`]
    : []),
];

const applicationErrors = (resources: Fields[]): string[] => {
  const [application] = resources;
  if (application === undefined || resources.length !== 1) {
    return [`객체 문서가 정확히 하나여야 한다(지금: ${resources.length}개)`];
  }
  if (application.apiVersion !== 'argoproj.io/v1alpha1' || application.kind !== 'Application') {
    return [
      `apiVersion: argoproj.io/v1alpha1, kind: Application이어야 한다(지금: ${String(application.apiVersion)}, ${String(application.kind)})`,
    ];
  }
  const spec = fields(application.spec) ?? {};
  const source = fields(spec.source);
  return [
    ...unexpectedKeys(spec, allowedSpecKeys).map(
      (key) => `spec.${key}가 있다 — 허용하는 키는 ${allowedSpecKeys.join(', ')}뿐이다. ${widen}`,
    ),
    ...(source === undefined ? ['spec.source가 객체로 있어야 한다'] : sourceErrors(source)),
  ];
};

const overrideFiles = (): string[] => readdirSync(overlay).filter((name) => name.startsWith(overrideFilePrefix));

try {
  const errors = [
    ...applicationErrors(readResources(applicationFile)).map((error) => ({ file: applicationFile, error })),
    ...overrideFiles().map((name) => ({
      file: `${overlay}/${name}`,
      error: `${overlay}에 ${name}가 있다 — Argo CD는 경로의 ${overrideFilePrefix}*.yaml을 spec.source에 합쳐 렌더하는데 CI 렌더는 이 파일을 읽지 않는다`,
    })),
  ];
  if (errors.length > 0) {
    for (const { file, error } of errors) console.log(`::error file=${file}::${error}`);
    process.exit(1);
  }
  console.log(
    `${applicationFile}: spec.source는 ${overlay}를 렌더 설정 없이 가리키고, 그 경로에 ${overrideFilePrefix}로 시작하는 항목이 없다`,
  );
} catch (error) {
  console.log(`::error file=${applicationFile}::${(error as Error).message}`);
  process.exit(1);
}
