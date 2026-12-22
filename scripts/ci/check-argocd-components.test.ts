import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const script = join(import.meta.dir, 'check-argocd-components.ts');
const repo = join(import.meta.dir, '../..');
const repoValues = join(repo, 'deploy/terraform/argocd-values.yaml');
const workDir = mkdtempSync(join(tmpdir(), 'argocd-components-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const fileOf = (name: string, content: string): string => {
  const file = join(workDir, name);
  writeFileSync(file, content);
  return file;
};

const { kubernetesVersion } = kubernetesOpenApi;
const cluster = `v${kubernetesVersion}`;
const otherVersion = 'v1.1';

const testedOf = (versions: Record<string, string>): string =>
  [
    '| Argo CD version | Kubernetes versions |',
    '|-----------------|---------------------|',
    ...Object.entries(versions).map(([minor, cell]) => `| ${minor} | ${cell} |`),
    '',
  ].join('\n');

const values = fileOf('values.yaml', `global:\n  image:\n    tag: v3.5.13@sha256:${'a'.repeat(64)}\n`);
const toolVersions = fileOf('tool-versions.sh', '#!/bin/sh\nKUSTOMIZE_VERSION=5.8.3\n');
const testedVersions = fileOf('tested.md', testedOf({ 3.6: otherVersion, 3.5: `${otherVersion}, ${cluster}` }));
const untestedVersions = fileOf('untested.md', testedOf({ 3.6: cluster, 3.5: otherVersion }));

const run = (...args: readonly string[]) => {
  const result = Bun.spawnSync([process.execPath, script, ...args]);
  return { exitCode: result.exitCode, lines: result.stdout.toString().trimEnd().split('\n') };
};

const toolVersionsSource = 'argoproj/argo-cd v3.5.13 hack/tool-versions.sh';
const testedVersionsSource = 'argoproj/argo-cd v3.5.13 docs/operator-manual/tested-kubernetes-versions.md';
const kustomizePass = `CI가 렌더에 쓰는 kustomize v5.8.3이 Argo CD가 쓰는 버전과 같다(${toolVersionsSource})`;
const kustomizeError = (shown: string) =>
  `::error::CI가 렌더에 쓰는 kustomize version 출력이 정확히 "v5.8.3"이어야 한다(지금: ${shown}, ${toolVersionsSource}) — ` +
  '.github/workflows/test.yml의 KUSTOMIZE_VERSION과 KUSTOMIZE_SHA256을 그 버전의 값으로 바꾼다';
const kubernetesError =
  `::error::Argo CD 3.5의 Tested versions(${otherVersion}, ${testedVersionsSource})에 클러스터 버전 ${cluster}이 없다 — ` +
  'docs/operations/deployment.md "Argo CD 버전" 규칙대로 deploy/terraform/argocd-values.yaml의 Argo CD 마이너를 바꾸거나, ' +
  'deploy/terraform/variables.tf의 kubernetes_version과 scripts/ci/pinned-kubernetes-openapi.ts를 표에 있는 버전으로 함께 바꾼다';

describe('입력', () => {
  test.each([[[]], [[values]], [[values, toolVersions]], [[values, toolVersions, testedVersions]]])(
    '인자 %j가 모자라면 오류',
    (args) => {
      expect(run(...args)).toEqual({
        exitCode: 1,
        lines: [
          '::error::Argo CD values 파일 경로, 받은 도구 버전 파일 경로, 받은 Tested versions 문서 경로, kustomize version 출력을 인자로 준다',
        ],
      });
    },
  );

  test('values 파일에 컴포넌트별 태그가 함께 있으면 그 파일을 붙여 오류', () => {
    const component = fileOf(
      'component-values.yaml',
      'global:\n  image:\n    tag: v3.5.13\nserver:\n  image:\n    tag: v3.6.7\n',
    );
    const { exitCode, lines } = run(component, toolVersions, testedVersions, 'v5.8.3');
    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith(`::error::${component}: values가 정확히 global.image.tag 하나만 가져야 한다`);
  });

  test('values 파일이 YAML이 아니면 그 파일을 붙여 오류', () => {
    const broken = fileOf('broken-values.yaml', 'global: [\n');
    const { exitCode, lines } = run(broken, toolVersions, testedVersions, 'v5.8.3');
    expect(exitCode).toBe(1);
    expect(lines[0]).toStartWith(`::error::${broken}: YAML로 읽을 수 없다: `);
  });
});

describe('판정', () => {
  test('설치한 태그의 원문과 두 값이 모두 맞으면 통과', () => {
    expect(run(values, toolVersions, testedVersions, 'v5.8.3')).toEqual({
      exitCode: 0,
      lines: [
        kustomizePass,
        `Argo CD 3.5의 Tested versions(${otherVersion}, ${cluster}, ${testedVersionsSource})에 클러스터 버전 ${cluster}이 있다`,
      ],
    });
  });

  test('kustomize만 다르면 그 오류만 보인다', () => {
    expect(run(values, toolVersions, testedVersions, 'v5.7.0')).toEqual({ exitCode: 1, lines: [kustomizeError('"v5.7.0"')] });
  });

  test('kustomize version이 실패해 빈 문자열이 오면 오류', () => {
    expect(run(values, toolVersions, testedVersions, '')).toEqual({ exitCode: 1, lines: [kustomizeError('""')] });
  });

  test('설치한 마이너가 클러스터 버전을 시험하지 않았으면 다른 행에 있어도 오류', () => {
    expect(run(values, toolVersions, untestedVersions, 'v5.8.3')).toEqual({ exitCode: 1, lines: [kubernetesError] });
  });

  test('두 오류를 한 번에 모두 보인다', () => {
    expect(run(values, toolVersions, untestedVersions, 'v5.7.0')).toEqual({
      exitCode: 1,
      lines: [kustomizeError('"v5.7.0"'), kubernetesError],
    });
  });

  test('지금 main 모양: 저장소의 argocd-values.yaml에서 태그를 읽어 출처에 적는다', () => {
    const tag = /tag: (v[^@\s]+)@/.exec(readFileSync(repoValues, 'utf8'))?.[1];
    const minor = tag?.split('.').slice(0, 2).join('.').slice(1) ?? '';
    const tested = fileOf('main-tested.md', testedOf({ [minor]: cluster }));
    const { exitCode, lines } = run(repoValues, toolVersions, tested, 'v5.8.3');
    expect(exitCode).toBe(0);
    expect(lines).toEqual([
      `CI가 렌더에 쓰는 kustomize v5.8.3이 Argo CD가 쓰는 버전과 같다(argoproj/argo-cd ${tag} hack/tool-versions.sh)`,
      `Argo CD ${minor}의 Tested versions(${cluster}, argoproj/argo-cd ${tag} docs/operator-manual/tested-kubernetes-versions.md)에 클러스터 버전 ${cluster}이 있다`,
    ]);
  });
});

describe('CI 연결', () => {
  type Step = { readonly run?: string };
  const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as {
    jobs: { checks: { steps: Step[] } };
  };
  const runs = workflow.jobs.checks.steps.map(({ run }) => run?.trim() ?? '');
  const installStep = runs.findIndex((run) => run.includes('sudo install -m 0755 kustomize /usr/local/bin/kustomize'));
  const testStep = runs.indexOf(
    'bun test ./scripts/ci/markdown-table.test.ts ./scripts/ci/argocd-components.test.ts ./scripts/ci/fetch-argocd-release-files.test.ts ./scripts/ci/check-argocd-components.test.ts',
  );
  const fetchStep = runs.indexOf(
    'bun scripts/ci/fetch-argocd-release-files.ts deploy/terraform/argocd-values.yaml "$RUNNER_TEMP/argocd-tool-versions.sh" "$RUNNER_TEMP/argocd-tested-kubernetes-versions.md"',
  );
  const checkStep = runs.indexOf(
    'bun scripts/ci/check-argocd-components.ts deploy/terraform/argocd-values.yaml "$RUNNER_TEMP/argocd-tool-versions.sh" "$RUNNER_TEMP/argocd-tested-kubernetes-versions.md" "$(kustomize version)"',
  );
  const renderStep = runs.findIndex((run) => run.startsWith('kustomize build deploy/k8s/overlays/production'));

  test('checks job은 kustomize 설치 뒤, 렌더 앞에 테스트·원문 받기·검사 단계를 차례로 둔다', () => {
    expect(installStep).toBeGreaterThanOrEqual(0);
    expect(testStep).toBeGreaterThan(installStep);
    expect(fetchStep).toBeGreaterThan(testStep);
    expect(checkStep).toBeGreaterThan(fetchStep);
    expect(renderStep).toBeGreaterThan(checkStep);
  });
});
