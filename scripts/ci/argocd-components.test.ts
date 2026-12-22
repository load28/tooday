import { describe, expect, test } from 'bun:test';
import {
  kubernetesResult,
  kustomizeResult,
  readKustomizeVersion,
  readTestedKubernetesVersions,
  releaseFileSource,
  releaseFileUrl,
} from './argocd-components.ts';
import { argoCdReleaseFiles } from './pinned-argocd-release-files.ts';

const undecided = '판정하지 않는다. 원문의 꼴이 바뀌었으면 scripts/ci/argocd-components.ts가 읽는 규칙을 원문에 맞춘다';

const toolVersionsOf = (...lines: readonly string[]): string =>
  ['# renovate: depName=kubernetes-sigs/kustomize', 'HELM_VERSION=4.3.3', ...lines, 'oras_version=1.2.0', ''].join('\n');

const header = '| Argo CD version | Kubernetes versions |';
const delimiter = '|-----------------|---------------------|';
const testedOf = (...rows: readonly string[]): string => [header, delimiter, ...rows, ''].join('\n');
const tested = testedOf(
  '| 3.6 | v1.37, v1.36, v1.35, v1.34 |',
  '| 3.5 | v1.36, v1.35, v1.34, v1.33 |',
  '| 3.4 | v1.35, v1.34, v1.33, v1.32 |',
);

describe('readKustomizeVersion', () => {
  test('KUSTOMIZE_VERSION 줄의 버전을 읽는다', () => {
    expect(readKustomizeVersion(toolVersionsOf('KUSTOMIZE_VERSION=5.8.3'))).toEqual({ value: '5.8.3' });
    expect(readKustomizeVersion('KUSTOMIZE_VERSION=10.0.12')).toEqual({ value: '10.0.12' });
  });

  const lineError = (lines: readonly string[]) => ({
    error: `KUSTOMIZE_VERSION=로 시작하는 줄이 정확히 하나이고 전체가 KUSTOMIZE_VERSION=<주>.<부>.<패치>여야 한다(지금: ${JSON.stringify(lines)})`,
  });

  test.each([
    ['줄 없음', []],
    ['주석 처리한 줄', ['# KUSTOMIZE_VERSION=5.8.3']],
    ['옛 이름', ['kustomize5_version=5.8.3']],
    ['다른 이름의 뒷부분', ['OLD_KUSTOMIZE_VERSION=5.8.3']],
  ])('%s는 오류', (_, lines) => {
    expect(readKustomizeVersion(toolVersionsOf(...lines))).toEqual(lineError([]));
  });

  test.each([
    ['같은 줄 둘', ['KUSTOMIZE_VERSION=5.8.3', 'KUSTOMIZE_VERSION=5.8.3']],
    ['값이 다른 줄 둘', ['KUSTOMIZE_VERSION=5.8.3', 'KUSTOMIZE_VERSION=5.7.0']],
    ['둘째 줄의 꼴이 다름', ['KUSTOMIZE_VERSION=5.8.3', 'KUSTOMIZE_VERSION=latest']],
    ['값에 v', ['KUSTOMIZE_VERSION=v5.8.3']],
    ['값 뒤 공백', ['KUSTOMIZE_VERSION=5.8.3 ']],
    ['값 앞 공백', ['KUSTOMIZE_VERSION= 5.8.3']],
    ['따옴표', ['KUSTOMIZE_VERSION="5.8.3"']],
    ['줄 끝 주석', ['KUSTOMIZE_VERSION=5.8.3 # 주석']],
    ['패치 없음', ['KUSTOMIZE_VERSION=5.8']],
    ['프리릴리스', ['KUSTOMIZE_VERSION=5.8.3-rc1']],
    ['앞자리 0', ['KUSTOMIZE_VERSION=5.08.3']],
    ['빈 값', ['KUSTOMIZE_VERSION=']],
  ])('%s는 오류', (_, lines) => {
    expect(readKustomizeVersion(toolVersionsOf(...lines))).toEqual(lineError(lines));
  });
});

describe('readTestedKubernetesVersions', () => {
  test.each([
    [6, ['v1.37', 'v1.36', 'v1.35', 'v1.34']],
    [5, ['v1.36', 'v1.35', 'v1.34', 'v1.33']],
    [4, ['v1.35', 'v1.34', 'v1.33', 'v1.32']],
  ])('설치한 마이너 3.%i의 행을 읽는다', (minor, value) => {
    expect(readTestedKubernetesVersions(tested, { major: 3, minor })).toEqual({ value });
  });

  test('주·부가 모두 정확히 같은 행만 고른다', () => {
    const similar = testedOf('| 3.60 | v1.60 |', '| 13.6 | v1.13 |', '| 2.6 | v1.26 |', '| 3.6 | v1.36 |', '| v3.6 | v1.99 |');
    expect(readTestedKubernetesVersions(similar, { major: 3, minor: 6 })).toEqual({ value: ['v1.36'] });
    expect(readTestedKubernetesVersions(similar, { major: 3, minor: 60 })).toEqual({ value: ['v1.60'] });
  });

  const tableError = (count: number) => ({
    error: `머리 칸이 Argo CD version / Kubernetes versions인 표가 정확히 하나여야 한다(지금: ${count}개)`,
  });

  test.each([
    ['표 없음', 0, '본문뿐이다'],
    ['머리 칸 이름 다름', 0, tested.replace('Kubernetes versions', 'Kubernetes version')],
    ['머리 칸 순서 바뀜', 0, tested.replace(header, '| Kubernetes versions | Argo CD version |')],
    ['머리 칸이 더 있음', 0, tested.replace(header, `${header} Notes |`)],
    ['표가 둘', 2, `${tested}\n${tested}`],
  ])('%s은 오류', (_, count, markdown) => {
    expect(readTestedKubernetesVersions(markdown, { major: 3, minor: 6 })).toEqual(tableError(count));
  });

  test.each([
    ['행 없음', 0, tested, 7],
    ['같은 마이너 행 둘', 2, testedOf('| 3.6 | v1.37 |', '| 3.5 | v1.36 |', '| 3.6 | v1.36 |'), 6],
  ])('%s은 오류', (_, count, markdown, minor) => {
    expect(readTestedKubernetesVersions(markdown, { major: 3, minor })).toEqual({
      error: `Argo CD version 칸이 정확히 3.${minor}인 행이 하나여야 한다(지금: ${count}개)`,
    });
  });

  test.each([['| 3.6 |'], ['| 3.6 | v1.37 | v1.36 |']])('설치한 마이너 행 %j의 칸 수가 다르면 오류', (row) => {
    expect(readTestedKubernetesVersions(testedOf('| 3.7 | v1.38 |', row), { major: 3, minor: 6 })).toEqual({
      error: `4행의 칸이 정확히 2개여야 한다(지금: ${JSON.stringify(row)})`,
    });
  });

  test.each([
    [''],
    ['1.37, 1.36'],
    ['v1.37, 1.36'],
    ['v1.37 v1.36'],
    ['v1.37, v1.36,'],
    ['v1.37.4'],
    ['v1.37 - v1.34'],
    ['v1.037'],
  ])('Kubernetes versions 칸 %j는 오류', (cell) => {
    expect(readTestedKubernetesVersions(testedOf(`| 3.6 | ${cell} |`), { major: 3, minor: 6 })).toEqual({
      error: `3행 Kubernetes versions 칸이 쉼표로 나눈 v<주>.<부> 목록이어야 한다(지금: ${JSON.stringify(cell)})`,
    });
  });
});

describe('kustomizeResult', () => {
  const toolVersions = toolVersionsOf('KUSTOMIZE_VERSION=5.8.3');

  test('렌더에 쓰는 kustomize가 같은 버전이면 통과', () => {
    expect(kustomizeResult(toolVersions, '원문', 'v5.8.3')).toEqual({
      pass: 'CI가 렌더에 쓰는 kustomize v5.8.3이 Argo CD가 쓰는 버전과 같다(원문)',
    });
  });

  test.each([
    ['v5.7.0'],
    ['v5.8.30'],
    ['v5.8'],
    ['5.8.3'],
    ['v5.8.3 '],
    ['{Version:kustomize/v5.8.3}'],
    [''],
  ])('kustomize version 출력 %j는 오류', (rendererVersion) => {
    expect(kustomizeResult(toolVersions, '원문', rendererVersion)).toEqual({
      error:
        `CI가 렌더에 쓰는 kustomize version 출력이 정확히 "v5.8.3"이어야 한다(지금: ${JSON.stringify(rendererVersion)}, 원문) — ` +
        '.github/workflows/test.yml의 KUSTOMIZE_VERSION과 KUSTOMIZE_SHA256을 그 버전의 값으로 바꾼다',
    });
  });

  test('원문에서 버전을 읽지 못하면 출처를 붙여 판정하지 않는다', () => {
    const read = readKustomizeVersion('');
    expect(kustomizeResult('', '원문', '')).toEqual({ error: `원문: ${'error' in read ? read.error : ''} — ${undecided}` });
  });
});

describe('kubernetesResult', () => {
  const summary = (minor: string, versions: string, cluster: string) =>
    `Argo CD ${minor}의 Tested versions(${versions}, 원문)에 클러스터 버전 ${cluster}`;

  test.each([['1.37'], ['1.36'], ['1.34']])('설치한 마이너 행에 %s가 있으면 통과', (version) => {
    expect(kubernetesResult(tested, '원문', { major: 3, minor: 6 }, version)).toEqual({
      pass: `${summary('3.6', 'v1.37, v1.36, v1.35, v1.34', `v${version}`)}이 있다`,
    });
  });

  const fix =
    'docs/operations/deployment.md "Argo CD 버전" 규칙대로 deploy/terraform/argocd-values.yaml의 Argo CD 마이너를 바꾸거나, ' +
    'deploy/terraform/variables.tf의 kubernetes_version과 scripts/ci/pinned-kubernetes-openapi.ts를 표에 있는 버전으로 함께 바꾼다';

  test('다른 마이너 행에만 있는 버전은 오류', () => {
    expect(kubernetesResult(tested, '원문', { major: 3, minor: 5 }, '1.37')).toEqual({
      error: `${summary('3.5', 'v1.36, v1.35, v1.34, v1.33', 'v1.37')}이 없다 — ${fix}`,
    });
  });

  test.each([['1.3'], ['1.370'], ['1.38'], ['.37'], ['']])('부분만 같은 버전 %j는 오류', (version) => {
    expect(kubernetesResult(testedOf('| 3.6 | v1.37 |'), '원문', { major: 3, minor: 6 }, version)).toEqual({
      error: `${summary('3.6', 'v1.37', `v${version}`)}이 없다 — ${fix}`,
    });
  });

  test('원문에서 행을 읽지 못하면 출처를 붙여 판정하지 않는다', () => {
    expect(kubernetesResult(tested, '원문', { major: 3, minor: 7 }, '1.37')).toEqual({
      error: `원문: Argo CD version 칸이 정확히 3.7인 행이 하나여야 한다(지금: 0개) — ${undecided}`,
    });
  });
});

describe('고정한 출처 데이터', () => {
  test.each(Object.entries(argoCdReleaseFiles))('%s의 sha256이 소문자 hex 64자다', (_, { sha256 }) => {
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('URL과 출처 표기는 설치한 태그와 경로로 만든다', () => {
    const { toolVersions } = argoCdReleaseFiles;
    expect(releaseFileUrl('v3.6.7', toolVersions)).toBe(
      'https://raw.githubusercontent.com/argoproj/argo-cd/v3.6.7/hack/tool-versions.sh',
    );
    expect(releaseFileSource('v3.6.7', toolVersions)).toBe('argoproj/argo-cd v3.6.7 hack/tool-versions.sh');
  });
});
