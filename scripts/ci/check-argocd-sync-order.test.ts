import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-argocd-sync-order.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'argocd-sync-order-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

type Resource = Record<string, unknown>;
const resource = (apiVersion: string, kind: string, name: string, annotations?: unknown): Resource => ({
  apiVersion,
  kind,
  metadata: { name, namespace: 'tooday', ...(annotations === undefined ? {} : { annotations }) },
});
const wave = (value: unknown) => ({ 'argocd.argoproj.io/sync-wave': value });
const migrateHook = (waveValue: unknown = '0') => ({
  'argocd.argoproj.io/hook': 'Sync',
  'argocd.argoproj.io/hook-delete-policy': 'BeforeHookCreation',
  ...(waveValue === undefined ? {} : wave(waveValue)),
});
const bffConfig = (annotations: unknown = wave('-1')) => resource('v1', 'ConfigMap', 'bff-config-5h7k9', annotations);
const webConfig = resource('v1', 'ConfigMap', 'web-config-8c2m4', wave('-1'));
const externalSecret = (annotations: unknown = wave('-1')) =>
  resource('external-secrets.io/v1', 'ExternalSecret', 'bff-secrets', annotations);
const job = (annotations: unknown = migrateHook()) => resource('batch/v1', 'Job', 'bff-migrate', annotations);
const bff = (annotations: unknown = wave('1')) => resource('apps/v1', 'Deployment', 'bff', annotations);
const web = resource('apps/v1', 'Deployment', 'web', wave('1'));
const unordered: Resource[] = [
  { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'tooday' } },
  resource('v1', 'Service', 'bff'),
  resource('autoscaling/v2', 'HorizontalPodAutoscaler', 'bff'),
  resource('policy/v1', 'PodDisruptionBudget', 'bff'),
  resource('networking.k8s.io/v1', 'NetworkPolicy', 'bff'),
  resource('networking.k8s.io/v1', 'Ingress', 'tooday'),
];

type Parts = {
  readonly configs?: readonly Resource[];
  readonly jobs?: readonly Resource[];
  readonly apps?: readonly Resource[];
  readonly others?: readonly Resource[];
};
const render = ({
  configs = [bffConfig(), webConfig, externalSecret()],
  jobs = [job()],
  apps = [bff(), web],
  others = unordered,
}: Parts = {}): Resource[] => [...others, ...configs, ...jobs, ...apps];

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
const expectPassed = (result: { exitCode: number | null; stdout: string }) => {
  expect(errorsOf(result.stdout)).toEqual([]);
  expect(result.exitCode).toBe(0);
};

describe('통과', () => {
  test('지금 production 렌더 모양', () => {
    const { exitCode, stdout, file } = run(render());
    expect(exitCode).toBe(0);
    expect(stdout).toContain(
      `${file}: 리소스 12개 중 동기화 순서 대상 6개가 단계 순서를 지킨다 — 설정·비밀 3개 웨이브 -1, 마이그레이션 1개 웨이브 0, 앱 2개 웨이브 1`,
    );
  });

  test('단계 안 웨이브가 서로 다르다', () => {
    const { exitCode, stdout } = run(
      render({
        configs: [bffConfig(wave('-3')), externalSecret()],
        apps: [bff(), resource('apps/v1', 'Deployment', 'web', wave('5'))],
      }),
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain('설정·비밀 2개 웨이브 -3~-1, 마이그레이션 1개 웨이브 0, 앱 2개 웨이브 1~5');
  });

  test.each([
    ['v1 Secret이 설정·비밀 단계', render({ configs: [resource('v1', 'Secret', 'bff-secrets', wave('-1'))] })],
    ['순서 밖 종류의 웨이브는 보지 않는다(Service "7")', render({ others: [resource('v1', 'Service', 'bff', wave('7'))] })],
    ['순서 밖 종류의 웨이브가 정수가 아니어도 보지 않는다', render({ others: [resource('v1', 'Service', 'bff', wave('x'))] })],
    ['웨이브 간격(-5 / 0 / 9)', render({ configs: [bffConfig(wave('-5'))], apps: [bff(wave('9'))] })],
    ['마이그레이션 Job 둘', render({ jobs: [job(), resource('batch/v1', 'Job', 'bff-seed', migrateHook())] })],
    ['Job 웨이브 주석 없음(0)', render({ jobs: [job(migrateHook(undefined))] })],
    ['v1 Service(종류 이름이 순서 밖)', render({ others: [resource('v1', 'Service', 'bff')] })],
  ])('%s', (_, resources) => {
    expectPassed(run(resources));
  });
});

describe('웨이브 순서', () => {
  test.each([
    [
      'ConfigMap 웨이브 주석 없음(0 = Job 0)',
      render({ configs: [bffConfig({})] }),
      'ConfigMap tooday/bff-config-5h7k9(웨이브 0)가 Job tooday/bff-migrate(웨이브 0)보다 앞 웨이브여야 한다 — 설정·비밀 → 마이그레이션',
    ],
    [
      'ExternalSecret 웨이브 "0"',
      render({ configs: [externalSecret(wave('0'))] }),
      'ExternalSecret tooday/bff-secrets(웨이브 0)가 Job tooday/bff-migrate(웨이브 0)보다 앞 웨이브여야 한다',
    ],
    [
      'Deployment 웨이브 주석 없음',
      render({ apps: [bff({})] }),
      'Job tooday/bff-migrate(웨이브 0)가 Deployment tooday/bff(웨이브 0)보다 앞 웨이브여야 한다 — 마이그레이션 → 앱',
    ],
    [
      'Deployment 웨이브 "0"',
      render({ apps: [bff(wave('0'))] }),
      'Job tooday/bff-migrate(웨이브 0)가 Deployment tooday/bff(웨이브 0)보다 앞 웨이브여야 한다',
    ],
    [
      'Job 웨이브 "-1"(설정과 같다)',
      render({ configs: [bffConfig()], jobs: [job(migrateHook('-1'))] }),
      'ConfigMap tooday/bff-config-5h7k9(웨이브 -1)가 Job tooday/bff-migrate(웨이브 -1)보다 앞 웨이브여야 한다',
    ],
    [
      'Job 웨이브 "1"(앱과 같다)',
      render({ apps: [bff()], jobs: [job(migrateHook('1'))] }),
      'Job tooday/bff-migrate(웨이브 1)가 Deployment tooday/bff(웨이브 1)보다 앞 웨이브여야 한다',
    ],
  ])('%s', (_, resources, message) => {
    expectRejected(run(resources), message);
  });

  test('Deployment 웨이브 "-2"(Job보다 앞이자 설정·비밀보다 앞)는 Job과의 쌍만 어긴다', () => {
    expectRejected(
      run(render({ configs: [bffConfig(wave('-3'))], apps: [bff(wave('-2'))] })),
      'Job tooday/bff-migrate(웨이브 0)가 Deployment tooday/bff(웨이브 -2)보다 앞 웨이브여야 한다',
    );
  });

  test('늦은 ConfigMap 하나 × Job 하나는 한 줄', () => {
    const { exitCode, stdout } = run(render({ configs: [bffConfig(wave('0')), webConfig, externalSecret()] }));
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toEqual([expect.stringContaining('ConfigMap tooday/bff-config-5h7k9(웨이브 0)가 Job')]);
  });

  test('늦은 ConfigMap 둘은 두 줄', () => {
    const lateWebConfig = resource('v1', 'ConfigMap', 'web-config-8c2m4', wave('2'));
    const { exitCode, stdout } = run(render({ configs: [bffConfig(wave('0')), lateWebConfig, externalSecret()] }));
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toEqual([
      expect.stringContaining('ConfigMap tooday/bff-config-5h7k9(웨이브 0)가 Job tooday/bff-migrate(웨이브 0)'),
      expect.stringContaining('ConfigMap tooday/web-config-8c2m4(웨이브 2)가 Job tooday/bff-migrate(웨이브 0)'),
    ]);
  });

  test('둘째 Job만 앱보다 늦다', () => {
    expectRejected(
      run(render({ jobs: [job(), resource('batch/v1', 'Job', 'bff-seed', migrateHook('1'))], apps: [bff()] })),
      'Job tooday/bff-seed(웨이브 1)가 Deployment tooday/bff(웨이브 1)보다 앞 웨이브여야 한다',
    );
  });

  test('둘째 Deployment만 Job보다 이르다', () => {
    const { exitCode, stdout } = run(render({ apps: [bff(), resource('apps/v1', 'Deployment', 'web', wave('0'))] }));
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toEqual([
      expect.stringContaining('Job tooday/bff-migrate(웨이브 0)가 Deployment tooday/web(웨이브 0)'),
    ]);
  });
});

describe('웨이브 값', () => {
  test.each(['-1x', '+1', '01', '-0', ''])('값 %p', (value) => {
    expectRejected(
      run(render({ configs: [bffConfig(wave(value))] })),
      `ConfigMap tooday/bff-config-5h7k9: argocd.argoproj.io/sync-wave 값을 웨이브 정수로 읽을 수 없다(지금: ${JSON.stringify(value)}) — + 기호·앞자리 0·-0이 없는 9자리 이하 10진 정수여야 한다`,
    );
  });

  test.each([
    ['숫자 1', 1],
    ['null', null],
  ])('문자열이 아닌 값 %s', (_, value) => {
    expectRejected(
      run(render({ apps: [bff(wave(value)), web] })),
      `Deployment tooday/bff: argocd.argoproj.io/sync-wave 값을 웨이브 정수로 읽을 수 없다(지금: ${JSON.stringify(value)})`,
    );
  });
});

describe('실행 방식', () => {
  test.each([
    ['없음', undefined, '없음'],
    ['PreSync', 'PreSync', '"PreSync"'],
    ['Sync,PostSync', 'Sync,PostSync', '"Sync,PostSync"'],
    ['앞 공백', ' Sync', '" Sync"'],
    ['소문자', 'sync', '"sync"'],
  ])('Job hook %s', (_, hook, shown) => {
    const annotations = {
      'argocd.argoproj.io/hook-delete-policy': 'BeforeHookCreation',
      ...wave('0'),
      ...(hook === undefined ? {} : { 'argocd.argoproj.io/hook': hook }),
    };
    expectRejected(
      run(render({ jobs: [job(annotations)] })),
      `Job tooday/bff-migrate: argocd.argoproj.io/hook 값이 정확히 Sync여야 한다(지금: ${shown}) — Job의 spec.template은 바꿀 수 없어`,
    );
  });

  const hookOn = (waveValue: string, hook: string) => ({ ...wave(waveValue), 'argocd.argoproj.io/hook': hook });
  const nonHookStages = [
    ['ConfigMap', (hook: string) => render({ configs: [bffConfig(hookOn('-1', hook))] }), 'ConfigMap tooday/bff-config-5h7k9'],
    ['Deployment', (hook: string) => render({ apps: [bff(hookOn('1', hook))] }), 'Deployment tooday/bff'],
  ] as const;
  const nonHookCases = nonHookStages.flatMap((stage) => ['Sync', 'PreSync', 'Skip', ''].map((hook) => [...stage, hook] as const));

  test.each(nonHookCases)('%s에 hook %p', (_, resources, label, hook) => {
    expectRejected(
      run(resources(hook)),
      `${label}: argocd.argoproj.io/hook 값이 없어야 한다(지금: ${JSON.stringify(hook)}) — 훅이 아닌 일반 리소스여야`,
    );
  });
});

describe('단계가 비어 있다', () => {
  test.each([
    [
      '설정·비밀',
      render({ configs: [] }),
      '설정·비밀 단계 리소스(v1 ConfigMap, v1 Secret, external-secrets.io/v1 ExternalSecret)가 렌더에 없다',
    ],
    [
      '마이그레이션',
      render({ jobs: [] }),
      '마이그레이션 단계 리소스(batch/v1 Job)가 렌더에 없다 — 스키마는 새 코드가 뜨기 전에 바뀌어야 하고',
    ],
    ['앱', render({ apps: [] }), '앱 단계 리소스(apps/v1 Deployment)가 렌더에 없다'],
  ])('%s', (_, resources, message) => {
    expectRejected(run(resources), message);
  });
});

describe('종류는 apiVersion·kind 둘 다 단계 표와 같아야 한다', () => {
  test.each([
    ['batch/v1', 'CronJob'],
    ['batch/v2', 'Job'],
    ['apps/v1', 'StatefulSet'],
    ['apps/v1', 'DaemonSet'],
    ['apps/v1', 'ReplicaSet'],
    ['v1', 'Pod'],
    ['v1', 'ReplicationController'],
    ['apps/v1beta2', 'Deployment'],
    ['external-secrets.io/v1beta1', 'ExternalSecret'],
    ['v2', 'ConfigMap'],
    ['v2', 'Secret'],
  ])('%s %s', (apiVersion, kind) => {
    expectRejected(
      run(render({ others: [...unordered, resource(apiVersion, kind, 'extra', wave('1'))] })),
      `${kind} tooday/extra: ${apiVersion} ${kind}는 동기화 단계가 정해지지 않았다(단계 표의 종류: v1 ConfigMap, v1 Secret, external-secrets.io/v1 ExternalSecret, batch/v1 Job, apps/v1 Deployment) — 검사를 넓히는 변경이 먼저 필요하다`,
    );
  });
});

describe('metadata.annotations 모양', () => {
  test.each([
    ['null', null],
    ['배열', ['argocd.argoproj.io/sync-wave']],
    ['문자열', 'argocd.argoproj.io/sync-wave: "1"'],
  ])('%s', (_, annotations) => {
    expectRejected(run(render({ apps: [bff(annotations), web] })), 'Deployment tooday/bff: metadata.annotations가 객체여야 한다');
  });
});

describe('오류를 모두 모은다', () => {
  test('웨이브 오류 + 훅 오류 + 단계 없음이 한 번에 세 줄', () => {
    const { exitCode, stdout } = run(
      render({
        configs: [bffConfig(wave('-1x'))],
        jobs: [job({ ...migrateHook(), 'argocd.argoproj.io/hook': 'PreSync' })],
        apps: [],
      }),
    );
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toEqual([
      expect.stringContaining('ConfigMap tooday/bff-config-5h7k9: argocd.argoproj.io/sync-wave 값을 웨이브 정수로 읽을 수 없다'),
      expect.stringContaining('Job tooday/bff-migrate: argocd.argoproj.io/hook 값이 정확히 Sync여야 한다'),
      expect.stringContaining('앱 단계 리소스(apps/v1 Deployment)가 렌더에 없다'),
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
    const testStep = runs.indexOf('bun test ./scripts/ci/check-argocd-sync-order.test.ts');
    const checkStep = runs.indexOf('bun scripts/ci/check-argocd-sync-order.ts "$RUNNER_TEMP/production.yaml"');
    expect(testStep).toBeGreaterThanOrEqual(0);
    expect(checkStep).toBeGreaterThan(testStep);
  });
});
