import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-argocd-sync-policy.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'argocd-sync-policy-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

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
    retry:
      limit: 3
      backoff:
        duration: 30s
        factor: 2
        maxDuration: 5m
  # HPA가 바꾸는 레플리카 수는 Git과 달라도 정상이다
  ignoreDifferences:
    - group: apps
      kind: Deployment
      jsonPointers:
        - /spec/replicas
`;

const automated = { prune: true, selfHeal: true };
const syncPolicy = {
  automated,
  syncOptions: ['CreateNamespace=true', 'ServerSideApply=true'],
  retry: { limit: 3, backoff: { duration: '30s', factor: 2, maxDuration: '5m' } },
};
const replicas = { group: 'apps', kind: 'Deployment', jsonPointers: ['/spec/replicas'] };
const spec = {
  project: 'tooday',
  source: { repoURL: 'https://github.com/load28/tooday.git', targetRevision: 'main', path: 'deploy/k8s/overlays/production' },
  destination: { server: 'https://kubernetes.default.svc', namespace: 'tooday' },
  syncPolicy,
  ignoreDifferences: [replicas],
};
const metadata = { name: 'tooday-production', namespace: 'argocd' };
const application = (changedSpec: Record<string, unknown>, changedMetadata: Record<string, unknown> = metadata) => ({
  apiVersion: 'argoproj.io/v1alpha1',
  kind: 'Application',
  metadata: changedMetadata,
  spec: changedSpec,
});

let caseCount = 0;
const runWith = (applicationText: string) => {
  caseCount += 1;
  const file = join(workDir, `application-${caseCount}.yaml`);
  writeFileSync(file, applicationText);
  const result = Bun.spawnSync([process.execPath, script, file]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString(), file };
};
const run = (changedSpec: Record<string, unknown>) => runWith(JSON.stringify(application(changedSpec)));
const withSyncPolicy = (changed: Record<string, unknown>) => run({ ...spec, syncPolicy: changed });
const withAutomated = (changed: unknown) => withSyncPolicy({ ...syncPolicy, automated: changed });
const withSyncOptions = (syncOptions: unknown) => withSyncPolicy({ ...syncPolicy, syncOptions });
const withIgnoreDifferences = (ignoreDifferences: unknown) => run({ ...spec, ignoreDifferences });
const withAnnotations = (annotations: unknown) => runWith(JSON.stringify(application(spec, { ...metadata, annotations })));
const errorsOf = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error'));
const expectRejected = (result: { exitCode: number | null; stdout: string }, message: string) => {
  expect(result.exitCode).toBe(1);
  expect(errorsOf(result.stdout)).toHaveLength(1);
  expect(errorsOf(result.stdout)[0]).toContain(message);
};

describe('통과', () => {
  test('지금 production Application 모양(주석 포함)', () => {
    const { exitCode, stdout, file } = runWith(currentApplicationText);
    expect(exitCode).toBe(0);
    expect(stdout).toContain(
      `${file}: 허용하지 않은 Application 주석이 없고, spec.syncPolicy.automated는 prune·selfHeal이 true이고`,
    );
  });

  test.each([
    ['syncOptions가 CreateNamespace=true만', () => withSyncOptions(['CreateNamespace=true'])],
    ['syncOptions가 ServerSideApply=true만', () => withSyncOptions(['ServerSideApply=true'])],
    ['syncOptions가 빈 배열', () => withSyncOptions([])],
    ['같은 허용 옵션이 두 번', () => withSyncOptions(['ServerSideApply=true', 'ServerSideApply=true'])],
    [
      'syncOptions가 없다',
      () => {
        const { syncOptions: _, ...rest } = syncPolicy;
        return withSyncPolicy(rest);
      },
    ],
    [
      'retry가 없다',
      () => {
        const { retry: _, ...rest } = syncPolicy;
        return withSyncPolicy(rest);
      },
    ],
    ['retry 값이 다르다', () => withSyncPolicy({ ...syncPolicy, retry: { limit: -1, refresh: true } })],
    [
      'ignoreDifferences가 없다',
      () => {
        const { ignoreDifferences: _, ...rest } = spec;
        return run(rest);
      },
    ],
    ['ignoreDifferences가 빈 배열', () => withIgnoreDifferences([])],
    ['annotations가 빈 객체', () => withAnnotations({})],
    ['같은 허용 필드를 두 항목에', () => withIgnoreDifferences([replicas, replicas])],
    [
      '한 항목에 같은 허용 포인터 두 번',
      () => withIgnoreDifferences([{ ...replicas, jsonPointers: ['/spec/replicas', '/spec/replicas'] }]),
    ],
  ])('%s', (_, result) => {
    expect(result().exitCode).toBe(0);
  });
});

describe('거부 — Application 주석', () => {
  test.each([
    ['skip-reconcile "true"', 'argocd.argoproj.io/skip-reconcile', 'true'],
    ['skip-reconcile "false"', 'argocd.argoproj.io/skip-reconcile', 'false'],
    ['manifest-generate-paths "."', 'argocd.argoproj.io/manifest-generate-paths', '.'],
    ['관련 없는 주석', 'notifications.argoproj.io/subscribe.on-sync-succeeded.slack', 'tooday'],
  ])('%s', (_, key, value) => {
    expectRejected(withAnnotations({ [key]: value }), `metadata.annotations.${key}가 있다`);
  });

  test('둘째 키도 따로 거부한다', () => {
    const { exitCode, stdout } = withAnnotations({
      'tooday/owner': 'platform',
      'argocd.argoproj.io/skip-reconcile': 'true',
    });
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toEqual([
      expect.stringContaining('metadata.annotations.tooday/owner가 있다'),
      expect.stringContaining('metadata.annotations.argocd.argoproj.io/skip-reconcile가 있다'),
    ]);
  });

  test('오류는 검사를 넓히는 변경을 요구한다', () => {
    const { stdout } = withAnnotations({ 'argocd.argoproj.io/skip-reconcile': 'true' });
    expect(errorsOf(stdout)[0]).toEndWith('검사를 넓히는 변경이 먼저 필요하다');
  });

  test.each([
    ['null', null],
    ['배열', ['argocd.argoproj.io/skip-reconcile']],
    ['문자열', 'argocd.argoproj.io/skip-reconcile=true'],
  ])('객체가 아니다 — %s', (_, annotations) => {
    expectRejected(withAnnotations(annotations), 'metadata.annotations가 객체여야 한다');
  });
});

describe('거부 — syncPolicy', () => {
  test('syncPolicy가 없다', () => {
    const { syncPolicy: _, ...rest } = spec;
    expectRejected(run(rest), 'spec.syncPolicy가 객체로 있어야 한다');
  });

  test('syncPolicy가 배열', () => {
    expectRejected(run({ ...spec, syncPolicy: [syncPolicy] }), 'spec.syncPolicy가 객체로 있어야 한다');
  });

  test('managedNamespaceMetadata', () => {
    expectRejected(
      withSyncPolicy({ ...syncPolicy, managedNamespaceMetadata: { labels: { team: 'tooday' } } }),
      'spec.syncPolicy.managedNamespaceMetadata가 있다',
    );
  });

  test('automated가 없다', () => {
    const { automated: _, ...rest } = syncPolicy;
    expectRejected(withSyncPolicy(rest), 'spec.syncPolicy.automated가 객체로 있어야 한다');
  });

  test('automated가 null', () => {
    expectRejected(withAutomated(null), 'spec.syncPolicy.automated가 객체로 있어야 한다');
  });
});

describe('거부 — automated', () => {
  test.each([
    ['prune: false', 'prune', false, 'false'],
    ['selfHeal: false', 'selfHeal', false, 'false'],
    ['selfHeal: "true"(문자열)', 'selfHeal', 'true', '"true"'],
    ['prune: 1', 'prune', 1, '1'],
  ])('%s', (_, key, value, shown) => {
    expectRejected(
      withAutomated({ ...automated, [key]: value }),
      `spec.syncPolicy.automated.${key}가 불리언 true여야 한다(지금: ${shown})`,
    );
  });

  test.each(['prune', 'selfHeal'])('%s가 없다', (key) => {
    const { [key as keyof typeof automated]: _, ...rest } = automated;
    expectRejected(withAutomated(rest), `spec.syncPolicy.automated.${key}가 불리언 true여야 한다(지금: undefined)`);
  });

  test.each([
    ['enabled', false],
    ['allowEmpty', true],
  ])('%s', (key, value) => {
    expectRejected(withAutomated({ ...automated, [key]: value }), `spec.syncPolicy.automated.${key}가 있다`);
  });
});

describe('거부 — syncOptions', () => {
  test.each([
    ['RespectIgnoreDifferences=true', 'RespectIgnoreDifferences=true'],
    ['Replace=true', 'Replace=true'],
    ['Prune=false', 'Prune=false'],
    ['끝 공백', 'ServerSideApply=true '],
    ['대소문자', 'serverSideApply=true'],
    ['허용 옵션으로 시작하는 다른 값', 'CreateNamespace=trueX'],
    ['허용 옵션의 일부', 'ServerSideApply'],
    ['숫자', 1],
  ])('%s', (_, option) => {
    expectRejected(
      withSyncOptions(['CreateNamespace=true', option]),
      `spec.syncPolicy.syncOptions[1] ${JSON.stringify(option)}는 허용하는 옵션`,
    );
  });

  test.each([
    ['문자열', 'ServerSideApply=true'],
    ['null', null],
  ])('배열이 아니다 — %s', (_, syncOptions) => {
    expectRejected(withSyncOptions(syncOptions), 'spec.syncPolicy.syncOptions가 배열이어야 한다');
  });
});

describe('거부 — ignoreDifferences', () => {
  test.each([
    ['kind StatefulSet', { ...replicas, kind: 'StatefulSet' }, 'apps/StatefulSet "/spec/replicas"'],
    ['group ""', { ...replicas, group: '' }, '/Deployment "/spec/replicas"'],
    ['group 없음', { kind: 'Deployment', jsonPointers: ['/spec/replicas'] }, 'undefined/Deployment "/spec/replicas"'],
    ['kind 없음', { group: 'apps', jsonPointers: ['/spec/replicas'] }, 'apps/undefined "/spec/replicas"'],
    [
      'terminationGracePeriodSeconds',
      { ...replicas, jsonPointers: ['/spec/template/spec/terminationGracePeriodSeconds'] },
      'apps/Deployment "/spec/template/spec/terminationGracePeriodSeconds"',
    ],
    ['포인터 끝 /', { ...replicas, jsonPointers: ['/spec/replicas/'] }, 'apps/Deployment "/spec/replicas/"'],
  ])('%s', (_, entry, shown) => {
    expectRejected(withIgnoreDifferences([entry]), `spec.ignoreDifferences[0].jsonPointers[0]: ${shown}는 무시를 허용한 필드`);
  });

  test('둘째 포인터만 허용 밖', () => {
    expectRejected(
      withIgnoreDifferences([{ ...replicas, jsonPointers: ['/spec/replicas', '/metadata/annotations'] }]),
      'spec.ignoreDifferences[0].jsonPointers[1]: apps/Deployment "/metadata/annotations"는 무시를 허용한 필드',
    );
  });

  test('첫 항목은 허용, 둘째 항목 Ingress', () => {
    expectRejected(
      withIgnoreDifferences([replicas, { group: 'networking.k8s.io', kind: 'Ingress', jsonPointers: ['/metadata/annotations'] }]),
      'spec.ignoreDifferences[1].jsonPointers[0]: networking.k8s.io/Ingress "/metadata/annotations"는 무시를 허용한 필드',
    );
  });

  test.each([
    ['jqPathExpressions', ['.spec.replicas']],
    ['managedFieldsManagers', ['kube-controller-manager']],
    ['name', 'bff'],
    ['namespace', 'tooday'],
  ])('%s', (key, value) => {
    expectRejected(withIgnoreDifferences([{ ...replicas, [key]: value }]), `spec.ignoreDifferences[0].${key}가 있다`);
  });

  test.each([
    ['빈 배열', []],
    ['문자열', '/spec/replicas'],
  ])('jsonPointers가 %s', (_, jsonPointers) => {
    expectRejected(
      withIgnoreDifferences([{ ...replicas, jsonPointers }]),
      'spec.ignoreDifferences[0].jsonPointers가 비어 있지 않은 배열이어야 한다',
    );
  });

  test('jsonPointers가 없다(jqPathExpressions만)', () => {
    const { exitCode, stdout } = withIgnoreDifferences([
      { group: 'apps', kind: 'Deployment', jqPathExpressions: ['.spec.replicas'] },
    ]);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toEqual([
      expect.stringContaining('spec.ignoreDifferences[0].jqPathExpressions가 있다'),
      expect.stringContaining('spec.ignoreDifferences[0].jsonPointers가 비어 있지 않은 배열이어야 한다'),
    ]);
  });

  test('항목이 객체가 아니다', () => {
    expectRejected(withIgnoreDifferences(['/spec/replicas']), 'spec.ignoreDifferences[0]가 객체여야 한다');
  });

  test.each([
    ['객체', replicas],
    ['null', null],
  ])('배열이 아니다 — %s', (_, ignoreDifferences) => {
    expectRejected(withIgnoreDifferences(ignoreDifferences), 'spec.ignoreDifferences가 배열이어야 한다');
  });

  test('YAML에서 값 없이 쓴 ignoreDifferences(null)', () => {
    const text = currentApplicationText.replace(/ {2}ignoreDifferences:\n[\s\S]*$/, '  ignoreDifferences:\n');
    expectRejected(runWith(text), 'spec.ignoreDifferences가 배열이어야 한다');
  });

  test('YAML에서 값 없이 쓴 syncOptions(null)', () => {
    const text = currentApplicationText.replace(
      '    syncOptions:\n      - CreateNamespace=true\n      - ServerSideApply=true\n',
      '    syncOptions:\n',
    );
    expectRejected(runWith(text), 'spec.syncPolicy.syncOptions가 배열이어야 한다');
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

  test('인자가 없다', () => {
    const result = Bun.spawnSync([process.execPath, script]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain('::error::Argo CD Application 파일을 인자로 준다');
  });
});

describe('CI checks job', () => {
  type Step = { name?: string; run?: string };
  const runs = (
    Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as { jobs: { checks: { steps: Step[] } } }
  ).jobs.checks.steps.map(({ run }) => run?.trim() ?? '');
  const usesOf = (file: string) => runs.flatMap((run, index) => (run.includes(`scripts/ci/${file}`) ? [{ run, index }] : []));

  test('검사 단계는 render source 단계와 같은 Application 파일을 받는다', () => {
    const renderSource = usesOf('check-argocd-render-source.ts');
    expect(renderSource).toHaveLength(1);
    const applicationFile = /^bun scripts\/ci\/check-argocd-render-source\.ts (\S+) /.exec(renderSource[0]?.run ?? '')?.[1];
    expect(applicationFile).toBe('deploy/argocd/production.yaml');
    expect(usesOf('check-argocd-sync-policy.ts')).toEqual([
      { run: `bun scripts/ci/check-argocd-sync-policy.ts ${applicationFile}`, index: expect.any(Number) },
    ]);
  });

  test('테스트 단계가 검사 단계 앞에서 이 테스트를 돌린다', () => {
    const tests = usesOf('check-argocd-sync-policy.test.ts');
    expect(tests).toEqual([{ run: 'bun test ./scripts/ci/check-argocd-sync-policy.test.ts', index: expect.any(Number) }]);
    expect(tests[0]?.index).toBeLessThan(usesOf('check-argocd-sync-policy.ts')[0]?.index ?? -1);
  });
});
