import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-argocd-resource-annotations.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'argocd-resource-annotations-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

type Resource = Record<string, unknown>;
const resource = (apiVersion: string, kind: string, name: string, annotations?: unknown): Resource => ({
  apiVersion,
  kind,
  metadata: { name, namespace: 'tooday', ...(annotations === undefined ? {} : { annotations }) },
});
const wave = (value: unknown) => ({ 'argocd.argoproj.io/sync-wave': value });
const migrateHook = {
  'argocd.argoproj.io/hook': 'Sync',
  'argocd.argoproj.io/hook-delete-policy': 'BeforeHookCreation',
  'argocd.argoproj.io/sync-wave': '0',
};
const deployment = (annotations?: unknown) => resource('apps/v1', 'Deployment', 'bff', annotations);
const job = (annotations?: unknown, apiVersion = 'batch/v1') => resource(apiVersion, 'Job', 'bff-migrate', annotations);

const currentRender: Resource[] = [
  { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'tooday' } },
  resource('v1', 'ConfigMap', 'bff-config-5h7k9', wave('-1')),
  resource('v1', 'ConfigMap', 'web-config-8c2m4', wave('-1')),
  resource('v1', 'Service', 'bff', { 'alb.ingress.kubernetes.io/healthcheck-path': '/ready' }),
  deployment(wave('1')),
  resource('apps/v1', 'Deployment', 'web', wave('1')),
  job(migrateHook),
  resource('external-secrets.io/v1', 'ExternalSecret', 'bff-secrets', wave('-1')),
  resource('networking.k8s.io/v1', 'Ingress', 'tooday', {
    'alb.ingress.kubernetes.io/load-balancer-attributes': 'access_logs.s3.enabled=true',
  }),
];

let caseCount = 0;
const run = (resources: readonly Resource[]) => {
  caseCount += 1;
  const file = join(workDir, `rendered-${caseCount}.yaml`);
  writeFileSync(file, resources.map((item) => JSON.stringify(item)).join('\n---\n'));
  const result = Bun.spawnSync([process.execPath, script, file]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString(), file };
};
const errorsOf = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error'));
const expectRejected = (result: { exitCode: number | null; stdout: string }, message: string) => {
  expect(result.exitCode).toBe(1);
  expect(errorsOf(result.stdout)).toHaveLength(1);
  expect(errorsOf(result.stdout)[0]).toContain(message);
};

describe('통과', () => {
  test('지금 production 렌더 모양(마이그레이션 Job 훅·웨이브, 설정·비밀·앱 웨이브)', () => {
    const { exitCode, stdout, file } = run(currentRender);
    expect(exitCode).toBe(0);
    expect(stdout).toContain(`${file}: 리소스 9개의 Argo CD·Helm 주석 8개가 모두 허용 목록(`);
  });

  test.each([
    ['주석이 없는 리소스', () => run([deployment()])],
    ['빈 주석', () => run([deployment({})])],
    ['다른 이름공간 주석', () => run([deployment({ 'alb.ingress.kubernetes.io/scheme': 'internet-facing' })])],
    ['argoproj.io 주석(argocd. 서브도메인 아님)', () => run([deployment({ 'argoproj.io/x': 'y' })])],
    ['notargocd.argoproj.io 주석(점으로 나뉜 서브도메인 아님)', () => run([deployment({ 'notargocd.argoproj.io/x': 'y' })])],
    ['nothelm.sh 주석(점으로 나뉜 서브도메인 아님)', () => run([deployment({ 'nothelm.sh/x': 'y' })])],
    ['/ 없는 키 argocd.argoproj.io', () => run([deployment({ 'argocd.argoproj.io': 'y' })])],
    ['접두가 이름 쪽에만 있다(x/argocd.argoproj.io)', () => run([deployment({ 'x/argocd.argoproj.io': 'y' })])],
    ['웨이브 0', () => run([deployment(wave('0'))])],
    ['웨이브 -5', () => run([deployment(wave('-5'))])],
    ['웨이브 999999999', () => run([deployment(wave('999999999'))])],
    ['웨이브 -999999999', () => run([deployment(wave('-999999999'))])],
  ])('%s', (_, result) => {
    expect(result().exitCode).toBe(0);
  });
});

describe('허용 목록 밖 키는 값과 무관하게 거부한다', () => {
  test.each([
    ['sync-options Prune=false', 'argocd.argoproj.io/sync-options', 'Prune=false'],
    ['sync-options Delete=false', 'argocd.argoproj.io/sync-options', 'Delete=false'],
    ['sync-options ServerSideApply=true', 'argocd.argoproj.io/sync-options', 'ServerSideApply=true'],
    ['compare-options IgnoreExtraneous', 'argocd.argoproj.io/compare-options', 'IgnoreExtraneous'],
    ['tracking-id', 'argocd.argoproj.io/tracking-id', 'tooday-production:apps/Deployment:tooday/bff'],
    ['ignore-healthcheck', 'argocd.argoproj.io/ignore-healthcheck', 'true'],
    ['link.argocd.argoproj.io 서브도메인', 'link.argocd.argoproj.io/docs', 'https://example.com'],
    ['pref.argocd.argoproj.io 서브도메인', 'pref.argocd.argoproj.io/x', 'y'],
    ['helm.sh/hook', 'helm.sh/hook', 'pre-install'],
    ['helm.sh/resource-policy keep', 'helm.sh/resource-policy', 'keep'],
    ['helm.sh/hook-weight', 'helm.sh/hook-weight', '1'],
    ['대문자 접두의 웨이브(Argo CD가 읽지 못한다)', 'Argocd.argoproj.io/sync-wave', '1'],
    ['대문자 Helm 접두', 'HELM.SH/hook', 'pre-install'],
    ['/가 둘인 키(접두는 첫 / 앞)', 'argocd.argoproj.io/sync-options/x', 'Prune=false'],
  ])('%s', (_, key, value) => {
    expectRejected(run([deployment({ [key]: value })]), `Deployment tooday/bff: ${key}가 있다 — 허용하는 Argo CD·Helm 주석(`);
  });

  test('메시지 끝에 검사를 넓히는 변경이 먼저 필요하다고 적는다', () => {
    expectRejected(
      run([deployment({ 'argocd.argoproj.io/sync-options': 'Prune=false' })]),
      'sync-options Prune=false면 Git에서 지워도 남는다). 검사를 넓히는 변경이 먼저 필요하다',
    );
  });
});

describe('훅', () => {
  test.each(['Skip', 'Sync,Skip', 'PreSync', ' Sync', 'Sync ', 'sync', 'Sync,Sync', ''])('hook 값 %p', (value) => {
    expectRejected(
      run([job({ ...migrateHook, 'argocd.argoproj.io/hook': value })]),
      `Job tooday/bff-migrate: argocd.argoproj.io/hook 값이 정확히 Sync여야 한다(지금: ${JSON.stringify(value)})`,
    );
  });

  test.each([
    ['Deployment', deployment({ 'argocd.argoproj.io/hook': 'Sync' }), 'apps/v1 Deployment'],
    ['batch/v2 Job', job({ 'argocd.argoproj.io/hook': 'Sync' }, 'batch/v2'), 'batch/v2 Job'],
    ['apps/v1 Job', job({ 'argocd.argoproj.io/hook': 'Sync' }, 'apps/v1'), 'apps/v1 Job'],
    [
      'batch/v1 CronJob',
      resource('batch/v1', 'CronJob', 'bff-migrate', { 'argocd.argoproj.io/hook': 'Sync' }),
      'batch/v1 CronJob',
    ],
  ])('%s에 hook Sync', (_, target, current) => {
    expectRejected(run([target]), `argocd.argoproj.io/hook는 batch/v1 Job에만 둔다(지금: ${current})`);
  });

  test.each([
    'HookSucceeded',
    'BeforeHookCreation,HookSucceeded',
    ' BeforeHookCreation',
    'BeforeHookCreation,BeforeHookCreation',
    'beforehookcreation',
    '',
  ])('hook-delete-policy 값 %p', (value) => {
    expectRejected(
      run([job({ ...migrateHook, 'argocd.argoproj.io/hook-delete-policy': value })]),
      `argocd.argoproj.io/hook-delete-policy 값이 정확히 BeforeHookCreation여야 한다(지금: ${JSON.stringify(value)})`,
    );
  });

  test.each([
    ['Deployment', deployment({ 'argocd.argoproj.io/hook-delete-policy': 'BeforeHookCreation' }), 'apps/v1 Deployment'],
    [
      'batch/v1 CronJob',
      resource('batch/v1', 'CronJob', 'bff-migrate', { 'argocd.argoproj.io/hook-delete-policy': 'BeforeHookCreation' }),
      'batch/v1 CronJob',
    ],
  ])('%s에 hook-delete-policy BeforeHookCreation', (_, target, current) => {
    expectRejected(run([target]), `argocd.argoproj.io/hook-delete-policy는 batch/v1 Job에만 둔다(지금: ${current})`);
  });

  test('종류와 값이 둘 다 틀리면 오류 둘', () => {
    const { exitCode, stdout } = run([deployment({ 'argocd.argoproj.io/hook': 'PreSync' })]);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toHaveLength(2);
  });
});

describe('웨이브', () => {
  test.each(['-1x', '+1', '--1', '01', '-0', '1.5', '', ' 1', '1234567890', '-1234567890', '１'])('값 %p', (value) => {
    expectRejected(
      run([deployment(wave(value))]),
      `Deployment tooday/bff: argocd.argoproj.io/sync-wave 값이 + 기호·앞자리 0·-0이 없는 9자리 이하 10진 정수여야 한다(지금: ${JSON.stringify(value)})`,
    );
  });

  test.each([
    ['숫자 1', 1],
    ['불리언', true],
    ['null', null],
  ])('문자열이 아닌 값 %s', (_, value) => {
    expectRejected(
      run([deployment(wave(value))]),
      `argocd.argoproj.io/sync-wave 값이 문자열이어야 한다(지금: ${JSON.stringify(value)})`,
    );
  });
});

describe('metadata.annotations 모양', () => {
  test.each([
    ['null', null],
    ['배열', ['argocd.argoproj.io/sync-wave']],
    ['문자열', 'argocd.argoproj.io/sync-wave: "1"'],
  ])('%s', (_, annotations) => {
    expectRejected(run([deployment(annotations)]), 'Deployment tooday/bff: metadata.annotations가 객체여야 한다');
  });
});

describe('모든 리소스·모든 주석을 본다', () => {
  test('둘째 리소스만 나쁘다', () => {
    expectRejected(
      run([deployment(wave('1')), resource('v1', 'ConfigMap', 'bff-config', wave('-1x'))]),
      'ConfigMap tooday/bff-config: argocd.argoproj.io/sync-wave 값이',
    );
  });

  test('한 리소스의 둘째 주석만 나쁘다', () => {
    expectRejected(
      run([deployment({ 'argocd.argoproj.io/sync-wave': '1', 'argocd.argoproj.io/sync-options': 'Prune=false' })]),
      'argocd.argoproj.io/sync-options가 있다',
    );
  });

  test('나쁜 것이 셋이면 오류 줄 셋', () => {
    const { exitCode, stdout } = run([
      deployment({ 'argocd.argoproj.io/sync-options': 'Prune=false' }),
      job({ ...migrateHook, 'argocd.argoproj.io/hook': 'Skip' }),
      resource('v1', 'ConfigMap', 'bff-config', { 'helm.sh/resource-policy': 'keep' }),
    ]);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toEqual([
      expect.stringContaining('Deployment tooday/bff: argocd.argoproj.io/sync-options가 있다'),
      expect.stringContaining('Job tooday/bff-migrate: argocd.argoproj.io/hook 값이'),
      expect.stringContaining('ConfigMap tooday/bff-config: helm.sh/resource-policy가 있다'),
    ]);
  });
});

describe('입력', () => {
  test('인자가 없다', () => {
    const result = Bun.spawnSync([process.execPath, script]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain('::error::렌더한 매니페스트(kustomize build 출력) 파일 경로를 인자로 준다');
  });

  test('YAML로 읽을 수 없다', () => {
    const file = join(workDir, 'broken.yaml');
    writeFileSync(file, 'metadata: [');
    const result = Bun.spawnSync([process.execPath, script, file]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain(`::error file=${file}::YAML로 읽을 수 없다`);
  });
});

describe('CI 연결', () => {
  test('checks job은 이 검사의 테스트 단계를 검사 단계 앞에 둔다', () => {
    const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as {
      jobs: { checks: { steps: { run?: string }[] } };
    };
    const runs = workflow.jobs.checks.steps.map(({ run }) => run?.trim() ?? '');
    const testStep = runs.indexOf('bun test ./scripts/ci/check-argocd-resource-annotations.test.ts');
    const checkStep = runs.indexOf('bun scripts/ci/check-argocd-resource-annotations.ts "$RUNNER_TEMP/production.yaml"');
    expect(testStep).toBeGreaterThanOrEqual(0);
    expect(checkStep).toBeGreaterThan(testStep);
  });
});
