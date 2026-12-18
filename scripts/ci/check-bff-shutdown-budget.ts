import { readFileSync } from 'node:fs';
import { loadRuntimeConfig } from '../../apps/bff/src/platform/runtime-config.ts';

type Fields = Record<string, unknown>;
type EnvEntry = { value: string; source: string };
type Grace = { seconds: number; source: string };

const workloadName = 'bff';
const defaultGraceSeconds = 30;
const terminationLifecycleFields = ['preStop', 'stopSignal'] as const;
const restartingProbes = ['livenessProbe', 'startupProbe'] as const;

class BudgetError extends Error {}

const fields = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : undefined;

const list = (value: unknown, path: string): unknown[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new BudgetError(`${path}가 배열이 아니다`);
  return value;
};

const metadataOf = (resource: Fields): Fields => fields(resource.metadata) ?? {};

const readResources = (file: string): Fields[] => {
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new BudgetError(`YAML로 읽을 수 없다: ${(error as Error).message}`);
  }
  const documents = Array.isArray(parsed) ? parsed : [parsed];
  return documents.map(fields).filter((resource) => resource !== undefined);
};

const findDeployment = (resources: readonly Fields[]): Fields => {
  const matches = resources.filter((resource) => resource.kind === 'Deployment' && metadataOf(resource).name === workloadName);
  if (matches.length !== 1) {
    throw new BudgetError(`Deployment ${workloadName}가 정확히 하나여야 한다(${matches.length}개)`);
  }
  return matches[0] as Fields;
};

const findContainer = (podSpec: Fields): Fields => {
  const matches = list(podSpec.containers, 'spec.template.spec.containers').filter(
    (container) => fields(container)?.name === workloadName,
  );
  if (matches.length !== 1) {
    throw new BudgetError(`Deployment ${workloadName}에 컨테이너 ${workloadName}가 정확히 하나여야 한다(${matches.length}개)`);
  }
  return matches[0] as Fields;
};

const rejectTerminationLifecycle = (container: Fields): void => {
  const lifecycle = fields(container.lifecycle) ?? {};
  const present = terminationLifecycleFields.filter((field) => lifecycle[field] !== undefined);
  if (present.length > 0) {
    throw new BudgetError(
      `컨테이너 ${workloadName}에 lifecycle.${present.join('·')}가 있다 — 종료 순서가 바뀌어 이 검사의 예산 계산이 맞지 않는다. 검사를 넓히는 변경이 먼저 필요하다`,
    );
  }
};

const findConfigMap = (resources: readonly Fields[], name: unknown, namespace: unknown): Fields => {
  const matches = resources.filter(
    (resource) =>
      resource.kind === 'ConfigMap' && metadataOf(resource).name === name && metadataOf(resource).namespace === namespace,
  );
  if (matches.length !== 1) {
    throw new BudgetError(`envFrom이 가리키는 ConfigMap ${String(name)}가 렌더 결과에 정확히 하나여야 한다(${matches.length}개)`);
  }
  return matches[0] as Fields;
};

const configMapEntries = (configMap: Fields, prefix: string): [string, EnvEntry][] => {
  const name = String(metadataOf(configMap).name);
  return Object.entries(fields(configMap.data) ?? {}).map(([key, value]) => {
    if (typeof value !== 'string') throw new BudgetError(`ConfigMap ${name}의 ${key} 값이 문자열이 아니다`);
    return [`${prefix}${key}`, { value, source: `ConfigMap ${name}` }];
  });
};

const envFromEntries = (resources: readonly Fields[], container: Fields, namespace: unknown): [string, EnvEntry][] =>
  list(container.envFrom, 'envFrom').flatMap((item) => {
    const source = fields(item) ?? {};
    const prefix = typeof source.prefix === 'string' ? source.prefix : '';
    if (source.secretRef !== undefined) return [];
    const configMapRef = fields(source.configMapRef);
    if (configMapRef === undefined)
      throw new BudgetError(`envFrom에 configMapRef·secretRef가 아닌 항목이 있다: ${JSON.stringify(item)}`);
    return configMapEntries(findConfigMap(resources, configMapRef.name, namespace), prefix);
  });

const envEntries = (container: Fields): [string, EnvEntry][] =>
  list(container.env, 'env').map((item) => {
    const variable = fields(item) ?? {};
    const name = String(variable.name);
    if (variable.valueFrom !== undefined) throw new BudgetError(`env ${name}가 valueFrom이라 값을 알 수 없다`);
    const value = typeof variable.value === 'string' ? variable.value : '';
    if (value.includes('$('))
      throw new BudgetError(
        `env ${name} 값에 $( 가 있다 — 쿠버네티스가 앞선 변수·서비스 변수로 펼치므로 매니페스트만으로 값이 정해지지 않는다($$( 이스케이프도 함께 거부한다)`,
      );
    return [name, { value, source: `컨테이너 env ${name}` }];
  });

const graceOf = (value: unknown, source: string): Grace => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new BudgetError(`${source}의 terminationGracePeriodSeconds가 0 이상의 정수가 아니다: ${JSON.stringify(value)}`);
  }
  return { seconds: value, source };
};

const killGraces = (podSpec: Fields, container: Fields): Grace[] => {
  const podGrace =
    podSpec.terminationGracePeriodSeconds === undefined
      ? { seconds: defaultGraceSeconds, source: '쿠버네티스 기본값' }
      : graceOf(podSpec.terminationGracePeriodSeconds, `Deployment ${workloadName}`);
  const probeGraces = restartingProbes.flatMap((probe) => {
    const value = fields(container[probe])?.terminationGracePeriodSeconds;
    return value === undefined ? [] : [graceOf(value, `컨테이너 ${workloadName} ${probe}`)];
  });
  return [podGrace, ...probeGraces];
};

const describeGraces = (graces: readonly Grace[]): string =>
  graces.map(({ seconds, source }) => `terminationGracePeriodSeconds ${seconds}초(${source})`).join(', ');

const input = process.argv[2];
if (input === undefined) {
  console.log('::error::렌더한 매니페스트(kustomize build 출력) 파일 경로를 인자로 준다');
  process.exit(1);
}

try {
  const resources = readResources(input);
  const deployment = findDeployment(resources);
  const podSpec = fields(fields(fields(deployment.spec)?.template)?.spec) ?? {};
  const container = findContainer(podSpec);
  rejectTerminationLifecycle(container);

  const namespace = metadataOf(deployment).namespace;
  const env = new Map([...envFromEntries(resources, container, namespace), ...envEntries(container)]);
  const nodeEnv = env.get('NODE_ENV');
  if (nodeEnv === undefined) {
    throw new BudgetError(
      '유효 env에 NODE_ENV가 없다 — 이미지 ENV(apps/bff/Dockerfile)가 정하는 값은 렌더 결과로 확정할 수 없어 매니페스트(ConfigMap·env)에 있어야 한다',
    );
  }
  const runtime = loadRuntimeConfig(Object.fromEntries([...env].map(([key, { value }]) => [key, value])));
  const sourceOf = (key: string) => env.get(key)?.source ?? 'loadRuntimeConfig 기본값';

  const graces = killGraces(podSpec, container);
  const used = runtime.shutdownDrainDelayMs + runtime.shutdownTimeoutMs;
  const budget =
    `NODE_ENV ${nodeEnv.value}(${nodeEnv.source}), drain ${runtime.shutdownDrainDelayMs}ms(${sourceOf('BFF_SHUTDOWN_DRAIN_DELAY_MS')}) + ` +
    `요청 대기 ${runtime.shutdownTimeoutMs}ms(${sourceOf('BFF_SHUTDOWN_TIMEOUT_MS')}) = ${used}ms`;
  const exceeded = graces.filter(({ seconds }) => used >= seconds * 1000);
  if (exceeded.length > 0) {
    throw new BudgetError(
      `BFF 종료 예산이 강제 종료(SIGKILL) 시점보다 짧지 않다: ${budget}, ${describeGraces(exceeded)}. 합이 grace보다 작아야 한다`,
    );
  }
  const remainingMs = Math.min(...graces.map(({ seconds }) => seconds * 1000)) - used;
  console.log(
    `${input}: ${budget}, ${describeGraces(graces)}. 남는 ${remainingMs}ms(가장 짧은 grace 기준)는 정리 단계(풀·Redis 닫기)가 쓴다 — 앱은 이 단계에 상한을 두지 않는다`,
  );
} catch (error) {
  console.log(`::error file=${input}::${(error as Error).message}`);
  process.exit(1);
}
