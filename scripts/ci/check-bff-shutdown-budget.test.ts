import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRuntimeConfig } from '../../apps/bff/src/platform/runtime-config.ts';

const script = join(import.meta.dir, 'check-bff-shutdown-budget.ts');
const workDir = mkdtempSync(join(tmpdir(), 'bff-shutdown-budget-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const namespace = 'tooday';
const configName = 'bff-config-b9hbmt7f5b';

const configMap = (name: string, data: Record<string, unknown>) => ({
  apiVersion: 'v1',
  kind: 'ConfigMap',
  metadata: { name, namespace },
  data,
});

type PodOptions = {
  grace?: number | string | null;
  envFrom?: unknown[];
  env?: unknown[];
  lifecycle?: Record<string, unknown>;
  livenessProbe?: Record<string, unknown>;
  startupProbe?: Record<string, unknown>;
  containerName?: string;
};

const deployment = ({
  grace = 40,
  envFrom = [{ configMapRef: { name: configName } }, { secretRef: { name: 'bff-secrets' } }],
  env,
  lifecycle,
  livenessProbe,
  startupProbe,
  containerName = 'bff',
}: PodOptions = {}) => ({
  apiVersion: 'apps/v1',
  kind: 'Deployment',
  metadata: { name: 'bff', namespace },
  spec: {
    template: {
      spec: {
        ...(grace === null ? {} : { terminationGracePeriodSeconds: grace }),
        containers: [{ name: containerName, image: 'tooday-bff', envFrom, env, lifecycle, livenessProbe, startupProbe }],
      },
    },
  },
});

const productionConfig = (extra: Record<string, string> = {}) =>
  configMap(configName, { NODE_ENV: 'production', BFF_PORT: '3002', ...extra });

const webDeployment = { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'web', namespace } };

let fileCount = 0;
const runText = (content: string) => {
  fileCount += 1;
  const file = join(workDir, `rendered-${fileCount}.yaml`);
  writeFileSync(file, content);
  const result = Bun.spawnSync([process.execPath, script, file]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};
const run = (...resources: unknown[]) => runText(resources.map((resource) => JSON.stringify(resource)).join('\n---\n'));
const errorOf = (stdout: string) => stdout.split('\n').find((line) => line.startsWith('::error file='));
const probe = (grace?: number | string) => ({
  httpGet: { path: '/healthz', port: 3002 },
  ...(grace === undefined ? {} : { terminationGracePeriodSeconds: grace }),
});

describe('통과', () => {
  test('지금 렌더 결과 모양: grace 40, ConfigMap NODE_ENV=production → 5000 + 20000', () => {
    const { exitCode, stdout } = run(productionConfig(), webDeployment, deployment());
    expect(exitCode).toBe(0);
    expect(stdout).toContain('drain 5000ms(loadRuntimeConfig 기본값) + 요청 대기 20000ms(loadRuntimeConfig 기본값) = 25000ms');
    expect(stdout).toContain('terminationGracePeriodSeconds 40초(Deployment bff)');
    expect(stdout).toContain('남는 15000ms');
  });

  test('grace가 없으면 쿠버네티스 기본 30초 — 앱 기본값 25000 < 30000', () => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ grace: null }));
    expect(exitCode).toBe(0);
    expect(stdout).toContain('terminationGracePeriodSeconds 30초(쿠버네티스 기본값)');
  });

  test('경계 바로 위: grace 26 → 25000 < 26000', () => {
    expect(run(productionConfig(), deployment({ grace: 26 })).exitCode).toBe(0);
  });

  test('NODE_ENV=development면 loadRuntimeConfig가 정하는 개발 기본값을 그대로 쓴다', () => {
    const { shutdownDrainDelayMs, shutdownTimeoutMs } = loadRuntimeConfig({ NODE_ENV: 'development' });
    const { exitCode, stdout } = run(configMap(configName, { NODE_ENV: 'development' }), deployment({ grace: 21 }));
    expect(exitCode).toBe(0);
    expect(stdout).toContain(`NODE_ENV development(ConfigMap ${configName})`);
    expect(stdout).toContain(`drain ${shutdownDrainDelayMs}ms`);
    expect(stdout).toContain(`요청 대기 ${shutdownTimeoutMs}ms`);
  });

  test('envFrom 두 ConfigMap 중 뒤 것이 이긴다(뒤가 짧은 값)', () => {
    const { exitCode, stdout } = run(
      productionConfig(),
      configMap('first', { BFF_SHUTDOWN_TIMEOUT_MS: '35000' }),
      configMap('second', { BFF_SHUTDOWN_TIMEOUT_MS: '10000' }),
      deployment({
        envFrom: [
          { configMapRef: { name: configName } },
          { configMapRef: { name: 'first' } },
          { configMapRef: { name: 'second' } },
        ],
      }),
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain('요청 대기 10000ms(ConfigMap second)');
  });

  test('컨테이너 env가 ConfigMap 값을 덮는다(env가 짧은 값)', () => {
    const { exitCode, stdout } = run(
      productionConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '35000' }),
      deployment({ env: [{ name: 'BFF_SHUTDOWN_TIMEOUT_MS', value: '10000' }] }),
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain('요청 대기 10000ms(컨테이너 env BFF_SHUTDOWN_TIMEOUT_MS)');
  });

  test('prefix가 붙으면 다른 키가 된다 — X_BFF_SHUTDOWN_TIMEOUT_MS는 앱이 읽지 않는다', () => {
    const { exitCode, stdout } = run(
      productionConfig(),
      configMap('extra', { BFF_SHUTDOWN_TIMEOUT_MS: '35000' }),
      deployment({
        envFrom: [{ configMapRef: { name: configName } }, { configMapRef: { name: 'extra' }, prefix: 'X_' }],
      }),
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain('요청 대기 20000ms(loadRuntimeConfig 기본값)');
  });

  test('secretRef는 값이 저장소에 없어 읽지 않는다', () => {
    expect(
      run(
        productionConfig(),
        deployment({ envFrom: [{ configMapRef: { name: configName } }, { secretRef: { name: 'missing' } }] }),
      ).exitCode,
    ).toBe(0);
  });
});

describe('통과: 값 없는 env', () => {
  test('value 없는 env 항목은 빈 문자열로 ConfigMap 값을 덮는다 — 앱은 빈 값을 기본값으로 읽는다', () => {
    const { exitCode, stdout } = run(
      productionConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '35000' }),
      deployment({ env: [{ name: 'BFF_SHUTDOWN_TIMEOUT_MS' }] }),
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain('요청 대기 20000ms(컨테이너 env BFF_SHUTDOWN_TIMEOUT_MS)');
  });
});

describe('종료 grace 목록: pod·livenessProbe·startupProbe', () => {
  test('probe 값이 예산보다 크면 통과하고 모든 grace를 적는다 — 남는 시간은 가장 짧은 grace 기준', () => {
    const { exitCode, stdout } = run(
      productionConfig(),
      deployment({ grace: 40, livenessProbe: probe(30), startupProbe: probe(50) }),
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain(
      'terminationGracePeriodSeconds 40초(Deployment bff), terminationGracePeriodSeconds 30초(컨테이너 bff livenessProbe), terminationGracePeriodSeconds 50초(컨테이너 bff startupProbe)',
    );
    expect(stdout).toContain('남는 5000ms');
  });

  test('값 없는 probe는 pod 값을 물려받는다 — pod 31초 + probe 값 없음, 30500 < 31000', () => {
    const { exitCode, stdout } = run(
      productionConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '25500' }),
      deployment({ grace: 31, livenessProbe: probe(), startupProbe: probe() }),
    );
    expect(exitCode).toBe(0);
    expect(stdout).toContain('terminationGracePeriodSeconds 31초(Deployment bff). 남는 500ms');
  });

  test.each([
    ['livenessProbe', { livenessProbe: probe(10) }],
    ['startupProbe', { startupProbe: probe(10) }],
  ])('%s grace 10: probe 실패 재시작 때 25000 ≥ 10000', (name, probes) => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ grace: 40, ...probes }));
    expect(exitCode).toBe(1);
    const error = errorOf(stdout);
    expect(error).toContain(`terminationGracePeriodSeconds 10초(컨테이너 bff ${name})`);
    expect(error).not.toContain('40초');
  });

  test('pod 값도 그대로 검사한다 — probe 45 + pod 20이면 pod가 걸린다', () => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ grace: 20, livenessProbe: probe(45) }));
    expect(exitCode).toBe(1);
    const error = errorOf(stdout);
    expect(error).toContain('terminationGracePeriodSeconds 20초(Deployment bff)');
    expect(error).not.toContain('45초');
  });

  test('걸린 grace를 모두 적는다', () => {
    const { exitCode, stdout } = run(
      productionConfig(),
      deployment({ grace: 40, livenessProbe: probe(10), startupProbe: probe(20) }),
    );
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain(
      '= 25000ms, terminationGracePeriodSeconds 10초(컨테이너 bff livenessProbe), terminationGracePeriodSeconds 20초(컨테이너 bff startupProbe).',
    );
  });

  test.each([
    ['livenessProbe', '문자열', '10'],
    ['livenessProbe', '음수', -1],
    ['startupProbe', '소수', 40.5],
  ])('%s grace가 %s', (name, _, grace) => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ [name]: probe(grace) }));
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain(`컨테이너 bff ${name}의 terminationGracePeriodSeconds가 0 이상의 정수가 아니다`);
  });
});

describe('거부: 예산', () => {
  const rejectsBudget = (stdout: string, exitCode: number) => {
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('BFF 종료 예산이 강제 종료(SIGKILL) 시점보다 짧지 않다');
  };

  test('grace 20: 25000 ≥ 20000', () => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ grace: 20 }));
    rejectsBudget(stdout, exitCode);
  });

  test('경계: drain + 요청 대기 = grace × 1000 정확히(25000 = 25 × 1000)', () => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ grace: 25 }));
    rejectsBudget(stdout, exitCode);
  });

  test('grace 없음 + BFF_SHUTDOWN_TIMEOUT_MS=25000 → 5000 + 25000 = 기본 30초', () => {
    const { exitCode, stdout } = run(productionConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '25000' }), deployment({ grace: null }));
    rejectsBudget(stdout, exitCode);
    expect(errorOf(stdout)).toContain('terminationGracePeriodSeconds 30초(쿠버네티스 기본값)');
  });

  test('ConfigMap BFF_SHUTDOWN_TIMEOUT_MS=35000', () => {
    const { exitCode, stdout } = run(productionConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '35000' }), deployment());
    rejectsBudget(stdout, exitCode);
    expect(errorOf(stdout)).toContain(`요청 대기 35000ms(ConfigMap ${configName})`);
  });

  test('ConfigMap BFF_SHUTDOWN_DRAIN_DELAY_MS=25000', () => {
    const { exitCode, stdout } = run(productionConfig({ BFF_SHUTDOWN_DRAIN_DELAY_MS: '25000' }), deployment());
    rejectsBudget(stdout, exitCode);
  });

  test('컨테이너 env가 ConfigMap 값을 덮어 넘긴다', () => {
    const { exitCode, stdout } = run(
      productionConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '10000' }),
      deployment({ env: [{ name: 'BFF_SHUTDOWN_TIMEOUT_MS', value: '35000' }] }),
    );
    rejectsBudget(stdout, exitCode);
  });

  test('envFrom 두 ConfigMap 중 뒤 것이 이긴다(뒤가 긴 값)', () => {
    const { exitCode, stdout } = run(
      productionConfig(),
      configMap('first', { BFF_SHUTDOWN_TIMEOUT_MS: '10000' }),
      configMap('second', { BFF_SHUTDOWN_TIMEOUT_MS: '35000' }),
      deployment({
        envFrom: [
          { configMapRef: { name: configName } },
          { configMapRef: { name: 'first' } },
          { configMapRef: { name: 'second' } },
        ],
      }),
    );
    rejectsBudget(stdout, exitCode);
  });

  test('prefix를 붙여야 앱이 읽는 키가 된다', () => {
    const { exitCode, stdout } = run(
      productionConfig(),
      configMap('extra', { SHUTDOWN_TIMEOUT_MS: '35000' }),
      deployment({
        envFrom: [{ configMapRef: { name: configName } }, { configMapRef: { name: 'extra' }, prefix: 'BFF_' }],
      }),
    );
    rejectsBudget(stdout, exitCode);
    expect(errorOf(stdout)).toContain('요청 대기 35000ms(ConfigMap extra)');
  });
});

describe('거부: 계산할 수 없는 입력', () => {
  test.each([
    ['preStop', { preStop: { exec: { command: ['sleep', '5'] } } }, 'lifecycle.preStop'],
    ['stopSignal', { stopSignal: 'SIGINT' }, 'lifecycle.stopSignal'],
  ])('컨테이너 lifecycle.%s', (_, lifecycle, expected) => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ lifecycle }));
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain(expected);
  });

  test('Deployment bff 없음', () => {
    const { exitCode, stdout } = run(productionConfig(), webDeployment);
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('Deployment bff가 정확히 하나여야 한다(0개)');
  });

  test('Deployment bff 두 개', () => {
    const { exitCode, stdout } = run(productionConfig(), deployment(), deployment({ grace: 20 }));
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('Deployment bff가 정확히 하나여야 한다(2개)');
  });

  test('컨테이너 bff 없음', () => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ containerName: 'app' }));
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('컨테이너 bff가 정확히 하나여야 한다(0개)');
  });

  test('configMapRef 대상이 렌더 결과에 없다', () => {
    const { exitCode, stdout } = run(deployment());
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain(`ConfigMap ${configName}가 렌더 결과에 정확히 하나여야 한다(0개)`);
  });

  test('같은 이름 ConfigMap이 두 개', () => {
    const { exitCode, stdout } = run(productionConfig(), productionConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '35000' }), deployment());
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain(`ConfigMap ${configName}가 렌더 결과에 정확히 하나여야 한다(2개)`);
  });

  test('다른 namespace의 같은 이름 ConfigMap은 대상이 아니다', () => {
    const other = { ...productionConfig(), metadata: { name: configName, namespace: 'other' } };
    expect(run(other, deployment()).exitCode).toBe(1);
  });

  test('valueFrom env', () => {
    const { exitCode, stdout } = run(
      productionConfig(),
      deployment({ env: [{ name: 'BFF_SHUTDOWN_TIMEOUT_MS', valueFrom: { configMapKeyRef: { name: 'x', key: 'y' } } }] }),
    );
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('env BFF_SHUTDOWN_TIMEOUT_MS가 valueFrom이라 값을 알 수 없다');
  });

  test.each([
    ['$(VAR) 참조', '$(TIMEOUT)'],
    ['$$( 이스케이프', '$$(TIMEOUT)'],
  ])('env 값에 %s', (_, value) => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ env: [{ name: 'BFF_SHUTDOWN_TIMEOUT_MS', value }] }));
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('env BFF_SHUTDOWN_TIMEOUT_MS 값에 $( 가 있다');
  });

  test('ConfigMap 값의 $( 는 펼쳐지지 않으므로 거부하지 않는다(앱 규칙으로만 판단)', () => {
    const { exitCode, stdout } = run(productionConfig({ BFF_SHUTDOWN_TIMEOUT_MS: '$(TIMEOUT)' }), deployment());
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('BFF_SHUTDOWN_TIMEOUT_MS는 0 이상의 숫자여야 한다');
  });

  test('유효 env에 NODE_ENV가 없다(이미지 ENV는 렌더 결과로 확정할 수 없다)', () => {
    const { exitCode, stdout } = run(configMap(configName, { BFF_PORT: '3002' }), deployment({ grace: 21 }));
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('유효 env에 NODE_ENV가 없다');
  });

  test('NODE_ENV 규칙 밖 값은 loadRuntimeConfig가 거부한다', () => {
    const { exitCode, stdout } = run(configMap(configName, { NODE_ENV: 'Production' }), deployment());
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('NODE_ENV는 production·development·test 중 하나와 정확히 같아야 한다');
  });

  test.each([
    ['문자열', '40'],
    ['소수', 40.5],
    ['음수', -1],
  ])('grace가 %s', (_, grace) => {
    const { exitCode, stdout } = run(productionConfig(), deployment({ grace }));
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('Deployment bff의 terminationGracePeriodSeconds가 0 이상의 정수가 아니다');
  });

  test('ConfigMap data 값이 문자열이 아니다', () => {
    const { exitCode, stdout } = run(
      configMap(configName, { NODE_ENV: 'production', BFF_SHUTDOWN_TIMEOUT_MS: 15000 }),
      deployment(),
    );
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain(`ConfigMap ${configName}의 BFF_SHUTDOWN_TIMEOUT_MS 값이 문자열이 아니다`);
  });

  test.each([
    ['envFrom', { envFrom: { configMapRef: { name: configName } } as unknown as unknown[] }],
    ['env', { env: { name: 'BFF_SHUTDOWN_TIMEOUT_MS', value: '15000' } as unknown as unknown[] }],
  ])('%s가 배열이 아니다', (name, options) => {
    const { exitCode, stdout } = run(productionConfig(), deployment(options));
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain(`${name}가 배열이 아니다`);
  });

  test('envFrom 항목이 configMapRef·secretRef가 아니다(prefix만 있음)', () => {
    const { exitCode, stdout } = run(
      productionConfig(),
      deployment({ envFrom: [{ configMapRef: { name: configName } }, { prefix: 'X_' }] }),
    );
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('envFrom에 configMapRef·secretRef가 아닌 항목이 있다');
  });

  test('깨진 YAML', () => {
    const { exitCode, stdout } = runText('kind: Deployment\n  bad: [\n');
    expect(exitCode).toBe(1);
    expect(errorOf(stdout)).toContain('YAML로 읽을 수 없다');
  });

  test('인자 없음', () => {
    const result = Bun.spawnSync([process.execPath, script]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain('::error::렌더한 매니페스트');
  });
});
