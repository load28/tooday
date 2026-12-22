import { readImageTag } from './ci/argocd-support.ts';
import { type ImageTag, readOnlyImageTag } from './ci/image-tag.ts';
import type { Read } from './ci/markdown-table.ts';
import { kubernetesOpenApi } from './ci/pinned-kubernetes-openapi.ts';
import { type Fields, fields, readResources } from './ci/rendered-manifest.ts';

const nodeImagePattern = /^kindest\/node:(v((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))\.(?:0|[1-9][0-9]*))@sha256:[0-9a-f]{64}$/;

const readNodeVersion = ([config]: readonly Fields[]): Read<string> => {
  const nodes = Array.isArray(config?.nodes) ? config.nodes : [];
  const images = [...new Set(nodes.map((node) => fields(node)?.image))];
  const [image, ...otherImages] = images;
  const match = typeof image === 'string' && otherImages.length === 0 ? nodeImagePattern.exec(image) : null;
  const [, version, minor] = match ?? [];
  return version !== undefined && minor === kubernetesOpenApi.kubernetesVersion
    ? { value: version }
    : {
        error:
          `모든 노드의 image가 똑같이 kindest/node:v${kubernetesOpenApi.kubernetesVersion}.<패치>@sha256:<64자> 꼴이어야 한다(지금: ${JSON.stringify(images)}) — ` +
          '운영 클러스터의 쿠버네티스 마이너(scripts/ci/pinned-kubernetes-openapi.ts)와 같은 노드 이미지를 kind 릴리스에서 골라 다이제스트까지 적는다',
      };
};

const tagOf = (image: Read<ImageTag>): Read<string> => ('error' in image ? image : { value: image.value.tag });

const readMetricsServerVersion = (documents: readonly Fields[]): Read<string> =>
  tagOf(
    readOnlyImageTag(documents, {
      path: ['image', 'tag'],
      product: 'metrics-server',
      reason: '로컬 클러스터는 이 태그의 릴리스 매니페스트만 설치해서, 다른 값이 있으면 운영과 갈라진다',
    }),
  );

const readArgoCdVersion = (documents: readonly Fields[]): Read<string> => tagOf(readImageTag(documents));

const readers = new Map([
  ['node', readNodeVersion],
  ['metrics-server', readMetricsServerVersion],
  ['argocd', readArgoCdVersion],
]);

const fail: (error: string) => never = (error) => {
  console.error(error);
  process.exit(1);
};

const [component = '', input] = process.argv.slice(2);
const readVersion = readers.get(component);
if (readVersion === undefined || input === undefined) {
  fail(`${[...readers.keys()].join('|')} 중 하나와 버전을 적은 파일 경로를 인자로 준다`);
}

const version = readVersion(readResources(input));
if ('error' in version) fail(`${input}: ${version.error}`);
console.log(version.value);
