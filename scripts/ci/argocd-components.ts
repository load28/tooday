import { type ImageTag, type Minor, minorName, readImageTag } from './argocd-support.ts';
import { type Read, readTable } from './markdown-table.ts';
import type { ArgoCdReleaseFile } from './pinned-argocd-release-files.ts';
import { type Fields, readResources } from './rendered-manifest.ts';

export type Result = { readonly pass: string } | { readonly error: string };

const kustomizeKey = 'KUSTOMIZE_VERSION=';
const kustomizeLinePattern = /^KUSTOMIZE_VERSION=((0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))$/;
const testedHeader: readonly string[] = ['Argo CD version', 'Kubernetes versions'];
const kubernetesMinorPattern = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const undecided = '판정하지 않는다. 원문의 꼴이 바뀌었으면 scripts/ci/argocd-components.ts가 읽는 규칙을 원문에 맞춘다';

export const releaseFileUrl = (tag: string, { path }: Pick<ArgoCdReleaseFile, 'path'>): string =>
  `https://raw.githubusercontent.com/argoproj/argo-cd/${tag}/${path}`;

export const releaseFileSource = (tag: string, { path }: Pick<ArgoCdReleaseFile, 'path'>): string =>
  `argoproj/argo-cd ${tag} ${path}`;

const readValuesDocuments = (file: string): Read<readonly Fields[]> => {
  try {
    return { value: readResources(file) };
  } catch (error) {
    return { error: (error as Error).message };
  }
};

export const readImageTagFile = (file: string): Read<ImageTag> => {
  const documents = readValuesDocuments(file);
  const image = 'error' in documents ? documents : readImageTag(documents.value);
  return 'error' in image ? { error: `${file}: ${image.error}` } : image;
};

export const readKustomizeVersion = (toolVersions: string): Read<string> => {
  const lines = toolVersions.split('\n').filter((line) => line.startsWith(kustomizeKey));
  const [line, ...otherLines] = lines;
  const version = line === undefined || otherLines.length > 0 ? undefined : kustomizeLinePattern.exec(line)?.[1];
  return version === undefined
    ? {
        error: `${kustomizeKey}로 시작하는 줄이 정확히 하나이고 전체가 ${kustomizeKey}<주>.<부>.<패치>여야 한다(지금: ${JSON.stringify(lines)})`,
      }
    : { value: version };
};

const isTestedHeader = (cells: readonly string[]): boolean =>
  cells.length === testedHeader.length && testedHeader.every((name, index) => cells[index] === name);

export const readTestedKubernetesVersions = (markdown: string, installed: Minor): Read<readonly string[]> => {
  const table = readTable(markdown, { name: `머리 칸이 ${testedHeader.join(' / ')}인 표`, isHeader: isTestedHeader });
  if ('error' in table) return table;
  const rows = table.value.filter(({ cells }) => cells[0] === minorName(installed));
  const [row, ...otherRows] = rows;
  if (row === undefined || otherRows.length > 0) {
    return { error: `Argo CD version 칸이 정확히 ${minorName(installed)}인 행이 하나여야 한다(지금: ${rows.length}개)` };
  }
  const [, versionsCell, ...otherCells] = row.cells;
  if (versionsCell === undefined || otherCells.length > 0) {
    return { error: `${row.lineNumber}행의 칸이 정확히 ${testedHeader.length}개여야 한다(지금: ${JSON.stringify(row.line)})` };
  }
  const versions = versionsCell.split(',').map((version) => version.trim());
  return versions.every((version) => kubernetesMinorPattern.test(version))
    ? { value: versions }
    : {
        error: `${row.lineNumber}행 Kubernetes versions 칸이 쉼표로 나눈 v<주>.<부> 목록이어야 한다(지금: ${JSON.stringify(versionsCell)})`,
      };
};

export const kustomizeResult = (toolVersions: string, source: string, rendererVersion: string): Result => {
  const required = readKustomizeVersion(toolVersions);
  if ('error' in required) return { error: `${source}: ${required.error} — ${undecided}` };
  const expected = `v${required.value}`;
  return rendererVersion === expected
    ? { pass: `CI가 렌더에 쓰는 kustomize ${rendererVersion}이 Argo CD가 쓰는 버전과 같다(${source})` }
    : {
        error:
          `CI가 렌더에 쓰는 kustomize version 출력이 정확히 ${JSON.stringify(expected)}이어야 한다(지금: ${JSON.stringify(rendererVersion)}, ${source}) — ` +
          '.github/workflows/test.yml의 KUSTOMIZE_VERSION과 KUSTOMIZE_SHA256을 그 버전의 값으로 바꾼다',
      };
};

export const kubernetesResult = (testedVersions: string, source: string, installed: Minor, kubernetesVersion: string): Result => {
  const tested = readTestedKubernetesVersions(testedVersions, installed);
  if ('error' in tested) return { error: `${source}: ${tested.error} — ${undecided}` };
  const cluster = `v${kubernetesVersion}`;
  const summary = `Argo CD ${minorName(installed)}의 Tested versions(${tested.value.join(', ')}, ${source})에 클러스터 버전 ${cluster}`;
  return tested.value.includes(cluster)
    ? { pass: `${summary}이 있다` }
    : {
        error:
          `${summary}이 없다 — docs/operations/deployment.md "Argo CD 버전" 규칙대로 deploy/terraform/argocd-values.yaml의 Argo CD 마이너를 바꾸거나, ` +
          'deploy/terraform/variables.tf의 kubernetes_version과 scripts/ci/pinned-kubernetes-openapi.ts를 표에 있는 버전으로 함께 바꾼다',
      };
};
