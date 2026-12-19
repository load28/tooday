import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-argocd-render-source.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'argocd-render-source-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const overlayPath = 'deploy/k8s/overlays/production';

const currentApplicationText = `# 운영 Application(T062). main의 deploy/k8s/overlays/production을 동기화한다.
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: tooday-production
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
spec:
  project: tooday
  source:
    repoURL: https://github.com/load28/tooday.git
    targetRevision: main
    path: deploy/k8s/overlays/production
  destination:
    server: https://kubernetes.default.svc
    namespace: tooday
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
    syncOptions:
      - CreateNamespace=true
      - ServerSideApply=true
  # HPA가 바꾸는 레플리카 수는 Git과 달라도 정상이다
  ignoreDifferences:
    - group: apps
      kind: Deployment
      jsonPointers:
        - /spec/replicas
`;

const source = {
  repoURL: 'https://github.com/load28/tooday.git',
  targetRevision: 'main',
  path: overlayPath,
};
const spec = {
  project: 'tooday',
  source,
  destination: { server: 'https://kubernetes.default.svc', namespace: 'tooday' },
  syncPolicy: { automated: { prune: true, selfHeal: true } },
  ignoreDifferences: [{ group: 'apps', kind: 'Deployment', jsonPointers: ['/spec/replicas'] }],
};
const application = (changedSpec: Record<string, unknown>) => ({
  apiVersion: 'argoproj.io/v1alpha1',
  kind: 'Application',
  metadata: { name: 'tooday-production', namespace: 'argocd' },
  spec: changedSpec,
});

let caseCount = 0;
const runWith = (applicationText: string, overlayFiles: readonly string[] = [], overlayArgument = overlayPath) => {
  caseCount += 1;
  const caseDir = join(workDir, `case-${caseCount}`);
  mkdirSync(join(caseDir, overlayPath), { recursive: true });
  for (const name of overlayFiles) writeFileSync(join(caseDir, overlayPath, name), 'kustomize:\n  namePrefix: other-\n');
  writeFileSync(join(caseDir, 'application.yaml'), applicationText);
  const result = Bun.spawnSync([process.execPath, script, 'application.yaml', overlayArgument], { cwd: caseDir });
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};
const run = (changedSpec: Record<string, unknown>, overlayFiles?: readonly string[]) =>
  runWith(JSON.stringify(application(changedSpec)), overlayFiles);
const errorsOf = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error'));
const expectRejected = (result: { exitCode: number | null; stdout: string }, message: string) => {
  expect(result.exitCode).toBe(1);
  expect(errorsOf(result.stdout)).toHaveLength(1);
  expect(errorsOf(result.stdout)[0]).toContain(message);
};

describe('통과', () => {
  test('지금 production Application 모양(주석 포함)과 빈 오버레이 디렉터리', () => {
    const { exitCode, stdout } = runWith(currentApplicationText);
    expect(exitCode).toBe(0);
    expect(stdout).toContain(`application.yaml: spec.source는 ${overlayPath}를 렌더 설정 없이 가리키고`);
  });

  test.each([
    ['.gitkeep', '.gitkeep'],
    ['점으로 시작하지 않는 argocd-source.yaml(Argo CD가 읽지 않는다)', 'argocd-source.yaml'],
  ])('오버레이에 %s만 있다', (_, name) => {
    expect(run(spec, [name]).exitCode).toBe(0);
  });
});

describe('거부 — spec.source 렌더 설정', () => {
  test.each([
    ['kustomize', { commonAnnotations: { 'tooday/changed': 'true' } }],
    ['helm', { valuesObject: {} }],
    ['directory', { recurse: true }],
    ['plugin', { name: 'other' }],
    ['chart', 'tooday'],
    ['ref', 'values'],
    ['name', 'production'],
  ])('spec.source.%s', (key, value) => {
    expectRejected(run({ ...spec, source: { ...source, [key]: value } }), `spec.source.${key}가 있다`);
  });
});

describe('거부 — spec 키', () => {
  test.each([
    ['sources(source와 함께)', 'sources', { ...spec, sources: [source] }],
    ['빈 sources(source와 함께)', 'sources', { ...spec, sources: [] }],
    ['sourceHydrator', 'sourceHydrator', { ...spec, sourceHydrator: { drySource: source } }],
    ['info', 'info', { ...spec, info: [{ name: 'owner', value: 'tooday' }] }],
    ['revisionHistoryLimit', 'revisionHistoryLimit', { ...spec, revisionHistoryLimit: 3 }],
  ])('%s', (_, key, changedSpec) => {
    expectRejected(run(changedSpec), `spec.${key}가 있다`);
  });

  test('sources만 있고 source가 없다', () => {
    const { source: _, ...withoutSource } = spec;
    const { exitCode, stdout } = run({ ...withoutSource, sources: [source] });
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toEqual([
      expect.stringContaining('spec.sources가 있다'),
      expect.stringContaining('spec.source가 객체로 있어야 한다'),
    ]);
  });

  test('source가 없다', () => {
    const { source: _, ...withoutSource } = spec;
    expectRejected(run(withoutSource), 'spec.source가 객체로 있어야 한다');
  });
});

describe('거부 — 경로와 source 값', () => {
  test.each([
    ['다른 오버레이', 'deploy/k8s/overlays/local'],
    ['끝 /', `${overlayPath}/`],
    ['./ 앞붙임', `./${overlayPath}`],
    ['같은 경로로 시작하는 다른 경로', `${overlayPath}-canary`],
    ['CI 경로의 일부', 'deploy/k8s/overlays'],
  ])('path: %s', (_, path) => {
    expectRejected(
      run({ ...spec, source: { ...source, path } }),
      `spec.source.path가 CI가 렌더하는 경로 ${overlayPath}와 정확히 같아야 한다(지금: ${path})`,
    );
  });

  test.each([
    ['targetRevision: 1.10(YAML이 숫자 1.1로 읽음)', 'targetRevision', 'targetRevision: main', 'targetRevision: 1.10'],
    ['path: 123', 'path', `path: ${overlayPath}`, 'path: 123'],
  ])('문자열이 아닌 값 — %s', (_, key, from, to) => {
    expectRejected(runWith(currentApplicationText.replace(from, to)), `spec.source.${key}가 문자열로 있어야 한다`);
  });

  test.each(['repoURL', 'targetRevision', 'path'])('%s가 없다', (key) => {
    const { [key as keyof typeof source]: _, ...rest } = source;
    expectRejected(run({ ...spec, source: rest }), `spec.source.${key}가 문자열로 있어야 한다`);
  });
});

describe('거부 — 문서', () => {
  test.each([
    ['kind', { ...application(spec), kind: 'ApplicationSet' }],
    ['apiVersion', { ...application(spec), apiVersion: 'argoproj.io/v1beta1' }],
  ])('%s가 다르다', (_, document) => {
    expectRejected(runWith(JSON.stringify(document)), 'apiVersion: argoproj.io/v1alpha1, kind: Application이어야 한다');
  });

  test('객체 문서가 둘', () => {
    const document = JSON.stringify(application(spec));
    expectRejected(runWith(`${document}\n---\n${document}`), '객체 문서가 정확히 하나여야 한다(지금: 2개)');
  });

  test('깨진 YAML', () => {
    expectRejected(runWith('kind: Application\n  bad: [\n'), 'YAML로 읽을 수 없다');
  });
});

describe('거부 — 오버레이의 Argo CD 오버라이드 파일', () => {
  test.each(['.argocd-source.yaml', '.argocd-source-tooday-production.yaml', '.argocd-source-argocd_tooday-production.yaml'])(
    '%s',
    (name) => {
      expectRejected(run(spec, [name]), `${overlayPath}에 ${name}가 있다`);
    },
  );

  test('오버레이 디렉터리가 없다', () => {
    const { exitCode, stdout } = runWith(JSON.stringify(application(spec)), [], 'deploy/k8s/overlays/missing');
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)[0]).toContain('deploy/k8s/overlays/missing');
  });
});

describe('거부 — 인자', () => {
  test.each([[['application.yaml']], [[]]])('인자 %j', (args) => {
    const result = Bun.spawnSync([process.execPath, script, ...args]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain('::error::Argo CD Application 파일과 CI가 렌더하는 오버레이 경로를 인자로 준다');
  });
});

describe('CI checks job', () => {
  type Step = { name?: string; run?: string };
  const runs = (
    Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as { jobs: { checks: { steps: Step[] } } }
  ).jobs.checks.steps.map(({ run }) => run?.trim() ?? '');
  const renders = runs.flatMap((run, index) => {
    const path = /^kustomize build (\S+) > /.exec(run)?.[1];
    return path === undefined ? [] : [{ path, index }];
  });
  const usesOf = (file: string) => runs.flatMap((run, index) => (run.includes(`scripts/ci/${file}`) ? [{ run, index }] : []));

  test('검사 단계는 production Application과 유일한 렌더 단계의 경로를 받고, 렌더 앞에 있다', () => {
    expect(renders).toHaveLength(1);
    const [render] = renders;
    const checks = usesOf('check-argocd-render-source.ts');
    expect(checks).toEqual([
      {
        run: `bun scripts/ci/check-argocd-render-source.ts deploy/argocd/production.yaml ${render?.path}`,
        index: expect.any(Number),
      },
    ]);
    expect(checks[0]?.index).toBeLessThan(render?.index ?? -1);
  });

  test('테스트 단계가 검사 단계 앞에서 이 테스트를 돌린다', () => {
    const tests = usesOf('check-argocd-render-source.test.ts');
    expect(tests).toEqual([{ run: 'bun test ./scripts/ci/check-argocd-render-source.test.ts', index: expect.any(Number) }]);
    expect(tests[0]?.index).toBeLessThan(usesOf('check-argocd-render-source.ts')[0]?.index ?? -1);
  });
});
