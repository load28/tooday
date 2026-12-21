import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const script = join(import.meta.dir, 'check-workload-config-references.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'workload-config-references-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const { kubernetesVersion, tag } = kubernetesOpenApi;

const fixturePodSpecKeys = [
  'volumes',
  'initContainers',
  'containers',
  'ephemeralContainers',
  'imagePullSecrets',
  'hostNetwork',
  'hostIPC',
  'serviceAccountName',
  'terminationGracePeriodSeconds',
  'securityContext',
];
const fixtureContainerKeys = ['name', 'image', 'envFrom', 'env', 'ports', 'resources', 'securityContext', 'tty'];
const schemaOf = (keys: readonly string[]) => ({ type: 'object', properties: Object.fromEntries(keys.map((key) => [key, {}])) });
let openApiCount = 0;
const openApiFile = (content: string) => {
  openApiCount += 1;
  const file = join(workDir, `openapi-${openApiCount}.json`);
  writeFileSync(file, content);
  return file;
};
const openApi = openApiFile(
  JSON.stringify({
    openapi: '3.0.0',
    components: {
      schemas: {
        'io.k8s.api.core.v1.PodSpec': schemaOf(fixturePodSpecKeys),
        'io.k8s.api.core.v1.Container': schemaOf(fixtureContainerKeys),
      },
    },
  }),
);

type Resource = Record<string, unknown>;
const resource = (apiVersion: string, kind: string, name: string, rest: Resource = {}, namespace = 'tooday'): Resource => ({
  apiVersion,
  kind,
  metadata: { name, namespace },
  ...rest,
});
const configMap = (name: string, namespace?: string) => resource('v1', 'ConfigMap', name, { data: {} }, namespace);
const secret = (name: string, namespace?: string) => resource('v1', 'Secret', name, { data: {} }, namespace);
const externalSecret = (name: string, target?: unknown, namespace?: string) =>
  resource('external-secrets.io/v1', 'ExternalSecret', name, { spec: target === undefined ? {} : { target } }, namespace);
const container = (name: string, rest: Resource = {}): Resource => ({ name, image: `tooday-${name}`, ...rest });
const fromConfigMap = (name: unknown, rest: Resource = {}) => ({ configMapRef: { name, ...rest } });
const fromSecret = (name: unknown, rest: Resource = {}) => ({ secretRef: { name, ...rest } });
const tmpVolume = { name: 'tmp', emptyDir: {} };
const podTemplate = (podSpec: Resource) => ({ spec: { template: { spec: podSpec } } });
const deployment = (name: string, podSpec: Resource) => resource('apps/v1', 'Deployment', name, podTemplate(podSpec));

const bffEnvFrom = [fromConfigMap('bff-config-5h7k9'), fromSecret('bff-secrets')];
const bffPodSpec = (rest: Resource = {}): Resource => ({
  containers: [container('bff', { envFrom: bffEnvFrom })],
  volumes: [tmpVolume],
  ...rest,
});
const bff = (podSpec: Resource = bffPodSpec()) => deployment('bff', podSpec);
const migrate = resource('batch/v1', 'Job', 'bff-migrate', podTemplate(bffPodSpec()));
const web = deployment('web', {
  containers: [container('web', { envFrom: [fromConfigMap('web-config-8c2m4')] })],
  volumes: [tmpVolume],
});
const podless: Resource[] = [
  { apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'tooday' } },
  resource('v1', 'Service', 'bff'),
  resource('autoscaling/v2', 'HorizontalPodAutoscaler', 'bff'),
  resource('policy/v1', 'PodDisruptionBudget', 'bff'),
  resource('networking.k8s.io/v1', 'NetworkPolicy', 'bff'),
  resource('networking.k8s.io/v1', 'Ingress', 'tooday'),
];
const productionSecret = externalSecret('bff-secrets', { name: 'bff-secrets', creationPolicy: 'Owner' });

type Parts = {
  readonly targets?: readonly Resource[];
  readonly workloads?: readonly Resource[];
  readonly extra?: readonly Resource[];
};
const render = ({
  targets = [configMap('bff-config-5h7k9'), configMap('web-config-8c2m4'), productionSecret],
  workloads = [bff(), migrate, web],
  extra = [],
}: Parts = {}): Resource[] => [...podless, ...targets, ...workloads, ...extra];

let caseCount = 0;
const run = (resources: readonly Resource[]) => {
  caseCount += 1;
  const file = join(workDir, `rendered-${caseCount}.yaml`);
  writeFileSync(file, resources.map((item) => JSON.stringify(item)).join('\n---\n'));
  const result = Bun.spawnSync([process.execPath, script, file, openApi]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString(), file };
};
type Result = { exitCode: number | null; stdout: string };
const errorsOf = (stdout: string) =>
  stdout
    .split('\n')
    .filter((line) => line.startsWith('::error'))
    .map((line) => line.replace(/^::error file=[^:]*::/, ''));
const expectErrors = (result: Result, messages: readonly string[]) => {
  expect(errorsOf(result.stdout)).toEqual(messages);
  expect(result.exitCode).toBe(1);
};
const expectPassed = (result: Result) => {
  expect(errorsOf(result.stdout)).toEqual([]);
  expect(result.exitCode).toBe(0);
};

const missing = (label: string, where: string, target: 'ConfigMap' | 'Secret', name: string) =>
  `${label}: ${where}가 가리키는 ${target} tooday/${name}이 렌더에 없다 — ${
    target === 'ConfigMap'
      ? '없는 ConfigMap을 가리키면 파드가 뜨지 않고, optional이면 설정이 말없이 빠진다'
      : '없는 Secret을 가리키면 파드의 컨테이너가 하나도 뜨지 않고, optional이면 비밀이 말없이 빠진다'
  }`;
const bffWhere = 'spec.template.spec.containers[0](bff)';
const missingInBff = (where: string, target: 'ConfigMap' | 'Secret', name: string) =>
  missing('Deployment tooday/bff', `${bffWhere}.${where}`, target, name);
const widen = '검사를 넓히는 변경이 먼저 필요하다';
const bffWithEnvFrom = (envFrom: unknown) => bff(bffPodSpec({ containers: [container('bff', { envFrom })] }));

describe('통과', () => {
  test('지금 production 렌더 모양', () => {
    const { exitCode, stdout, file } = run(render());
    expect(exitCode).toBe(0);
    expect(stdout).toBe(
      `${file}: 리소스 12개 중 파드 템플릿 3개(Deployment tooday/bff, Job tooday/bff-migrate, Deployment tooday/web)의 ` +
        `키가 쿠버네티스 ${kubernetesVersion} 스키마(kubernetes ${tag} api/openapi-spec/v3/api__v1_openapi.json) 안에 있고 설정·비밀 참조 5개가 모두 렌더 안의 대상으로 풀린다 — ` +
        'ConfigMap tooday/bff-config-5h7k9, Secret tooday/bff-secrets, ConfigMap tooday/web-config-8c2m4\n',
    );
  });

  test('v1 Secret으로 풀린다', () => {
    expectPassed(run(render({ targets: [configMap('bff-config-5h7k9'), configMap('web-config-8c2m4'), secret('bff-secrets')] })));
  });

  test('참조 없는 키(prefix·fieldRef·resourceFieldRef·downwardAPI·serviceAccountToken)는 대상 없이 통과한다', () => {
    const podSpec = bffPodSpec({
      containers: [
        container('bff', {
          envFrom: [{ prefix: 'APP_', ...fromConfigMap('bff-config-5h7k9') }],
          env: [
            { name: 'PLAIN', value: '1' },
            { name: 'POD', valueFrom: { fieldRef: { fieldPath: 'metadata.name' } } },
            { name: 'CPU', valueFrom: { resourceFieldRef: { resource: 'limits.cpu' } } },
          ],
        }),
      ],
      volumes: [
        tmpVolume,
        { name: 'info', downwardAPI: { items: [] } },
        { name: 'token', projected: { sources: [{ downwardAPI: { items: [] } }, { serviceAccountToken: { path: 'token' } }] } },
      ],
    });
    expectPassed(run(render({ workloads: [bff(podSpec), migrate, web] })));
  });
});

describe('이름은 정확히 같아야 한다', () => {
  test.each([
    ['대소문자', 'Bff-config-5h7k9'],
    ['끝 공백', 'bff-config-5h7k9 '],
    ['해시 없는 base 이름', 'bff-config'],
  ])('%s', (_, name) => {
    expectErrors(run(render({ workloads: [bffWithEnvFrom([fromConfigMap(name), fromSecret('bff-secrets')]), migrate, web] })), [
      missingInBff('envFrom[0].configMapRef', 'ConfigMap', name),
    ]);
  });

  test('다른 namespace의 같은 이름은 풀지 못한다', () => {
    expectErrors(
      run(render({ targets: [configMap('bff-config-5h7k9', 'other'), configMap('web-config-8c2m4'), productionSecret] })),
      [
        missingInBff('envFrom[0].configMapRef', 'ConfigMap', 'bff-config-5h7k9'),
        missing('Job tooday/bff-migrate', `${bffWhere}.envFrom[0].configMapRef`, 'ConfigMap', 'bff-config-5h7k9'),
      ],
    );
  });
});

describe('종류가 같아야 한다', () => {
  test('Secret 참조를 같은 이름 ConfigMap이 풀지 못한다', () => {
    expectErrors(run(render({ workloads: [bffWithEnvFrom([fromSecret('bff-config-5h7k9')]), migrate, web] })), [
      missingInBff('envFrom[0].secretRef', 'Secret', 'bff-config-5h7k9'),
    ]);
  });

  test('ConfigMap 참조를 같은 이름 ExternalSecret 산출 Secret이 풀지 못한다', () => {
    expectErrors(run(render({ workloads: [bffWithEnvFrom([fromConfigMap('bff-secrets')]), migrate, web] })), [
      missingInBff('envFrom[0].configMapRef', 'ConfigMap', 'bff-secrets'),
    ]);
  });

  const configMapProduct = externalSecret('bff-settings', { manifest: { apiVersion: 'v1', kind: 'ConfigMap' } });
  test('manifest가 v1 ConfigMap이면 configMapRef로 풀린다', () => {
    expectPassed(
      run(
        render({
          workloads: [bffWithEnvFrom([...bffEnvFrom, fromConfigMap('bff-settings')]), migrate, web],
          extra: [configMapProduct],
        }),
      ),
    );
  });

  test('manifest가 v1 ConfigMap이면 secretRef로 풀리지 않는다', () => {
    expectErrors(
      run(
        render({
          workloads: [bffWithEnvFrom([...bffEnvFrom, fromSecret('bff-settings')]), migrate, web],
          extra: [configMapProduct],
        }),
      ),
      [missingInBff('envFrom[2].secretRef', 'Secret', 'bff-settings')],
    );
  });

  test('manifest가 ConfigMap·Secret이 아니면 어느 참조도 풀지 못한다', () => {
    const product = externalSecret('bff-app', { manifest: { apiVersion: 'argoproj.io/v1alpha1', kind: 'Application' } });
    expectErrors(
      run(
        render({
          workloads: [bffWithEnvFrom([fromConfigMap('bff-app'), fromSecret('bff-app')]), migrate, web],
          extra: [product],
        }),
      ),
      [
        missingInBff('envFrom[0].configMapRef', 'ConfigMap', 'bff-app'),
        missingInBff('envFrom[1].secretRef', 'Secret', 'bff-app'),
      ],
    );
  });
});

describe('ExternalSecret 산출물', () => {
  const withSecret = (target: unknown, namespace?: string) =>
    render({
      targets: [configMap('bff-config-5h7k9'), configMap('web-config-8c2m4'), externalSecret('bff-secrets', target, namespace)],
    });
  const unresolved = [
    missingInBff('envFrom[1].secretRef', 'Secret', 'bff-secrets'),
    missing('Job tooday/bff-migrate', `${bffWhere}.envFrom[1].secretRef`, 'Secret', 'bff-secrets'),
  ];

  test('target이 없으면 metadata.name으로 풀린다', () => {
    expectPassed(run(withSecret(undefined)));
  });

  test('target.name이 없으면 metadata.name으로 풀린다', () => {
    expectPassed(run(withSecret({ creationPolicy: 'Owner' })));
  });

  test('target.name이 다르면 metadata.name 참조는 풀리지 않는다', () => {
    expectErrors(run(withSecret({ name: 'bff-secret-values' })), unresolved);
  });

  test('다른 namespace의 ExternalSecret은 풀지 못한다', () => {
    expectErrors(run(withSecret({ name: 'bff-secrets' }, 'other')), unresolved);
  });

  test.each([
    ['숫자', 5],
    ['빈 문자열', ''],
    ['null', null],
  ])('target.name이 %s이면 오류', (_, name) => {
    expectErrors(run(withSecret({ name })), [
      `ExternalSecret tooday/bff-secrets: spec.target.name(없으면 metadata.name)이 비어 있지 않은 문자열이어야 한다(지금: ${JSON.stringify(name)})`,
      ...unresolved,
    ]);
  });

  test.each([
    ['문자열', 'bff-secrets'],
    ['배열', ['bff-secrets']],
    ['null', null],
  ])('target이 %s이면 오류', (_, target) => {
    expectErrors(run(withSecret(target)), [
      `ExternalSecret tooday/bff-secrets: spec.target이 객체여야 한다(지금: ${JSON.stringify(target)})`,
      ...unresolved,
    ]);
  });

  test.each([
    ['문자열', 'broken'],
    ['배열', [{ target: { name: 'bff-secrets' } }]],
    ['null', null],
  ])('spec이 %s이면 오류', (_, spec) => {
    const broken = resource('external-secrets.io/v1', 'ExternalSecret', 'bff-secrets', { spec });
    expectErrors(run(render({ targets: [configMap('bff-config-5h7k9'), configMap('web-config-8c2m4'), broken] })), [
      `ExternalSecret tooday/bff-secrets: spec이 객체여야 한다(지금: ${JSON.stringify(spec)})`,
      ...unresolved,
    ]);
  });

  test.each([
    ['kind 없음', { apiVersion: 'v1' }],
    ['apiVersion 빈 문자열', { apiVersion: '', kind: 'Secret' }],
    ['문자열', 'v1/Secret'],
  ])('manifest가 %s이면 오류', (_, manifest) => {
    expectErrors(run(withSecret({ manifest })), [
      `ExternalSecret tooday/bff-secrets: spec.target.manifest가 apiVersion·kind가 비어 있지 않은 문자열인 객체여야 한다(지금: ${JSON.stringify(manifest)})`,
      ...unresolved,
    ]);
  });

  test.each([['Owner'], ['Orphan'], ['CreateOrMerge']])('creationPolicy %s는 Secret을 만든다', (creationPolicy) => {
    expectPassed(run(withSecret({ name: 'bff-secrets', creationPolicy })));
  });

  test.each([['Merge'], ['None']])('creationPolicy %s는 Secret을 만들지 않는다', (creationPolicy) => {
    expectErrors(run(withSecret({ name: 'bff-secrets', creationPolicy })), unresolved);
  });

  test.each([['Merge'], ['None']])('creationPolicy %s여도 같은 이름 v1 Secret이 있으면 풀린다', (creationPolicy) => {
    const resources = withSecret({ name: 'bff-secrets', creationPolicy });
    expectPassed(run([...resources, secret('bff-secrets')]));
  });

  test('manifest가 v1 ConfigMap이어도 creationPolicy Merge면 만들지 않는다', () => {
    const product = externalSecret('bff-settings', {
      manifest: { apiVersion: 'v1', kind: 'ConfigMap' },
      creationPolicy: 'Merge',
    });
    expectErrors(
      run(
        render({ workloads: [bffWithEnvFrom([...bffEnvFrom, fromConfigMap('bff-settings')]), migrate, web], extra: [product] }),
      ),
      [missingInBff('envFrom[2].configMapRef', 'ConfigMap', 'bff-settings')],
    );
  });

  test.each([['owner'], ['OWNER'], [''], [' Owner'], [5], [null]])('creationPolicy %p는 오류', (creationPolicy) => {
    expectErrors(run(withSecret({ name: 'bff-secrets', creationPolicy })), [
      `ExternalSecret tooday/bff-secrets: spec.target.creationPolicy 값이 정확히 Owner·Orphan·CreateOrMerge·Merge·None 중 하나이거나 없어야 한다(지금: ${JSON.stringify(creationPolicy)})`,
      ...unresolved,
    ]);
  });
});

describe('optional 값과 무관하게 대상이 있어야 한다', () => {
  test.each([[true], [false]])('optional: %p', (optional) => {
    expectErrors(
      run(render({ workloads: [bffWithEnvFrom([...bffEnvFrom, fromConfigMap('bff-extra', { optional })]), migrate, web] })),
      [missingInBff('envFrom[2].configMapRef', 'ConfigMap', 'bff-extra')],
    );
  });
});

type Target = 'ConfigMap' | 'Secret';
type Place = {
  readonly name: string;
  readonly target: Target;
  readonly podSpec: (ref: string) => Resource;
  readonly where: string;
};

const extraContainer = (rest: Resource) => container('extra', rest);
const containerPlaces = (list: string, index: number): Place[] => {
  const podSpec = (rest: Resource) =>
    list === 'containers'
      ? bffPodSpec({ containers: [container('bff', { envFrom: bffEnvFrom }), extraContainer(rest)] })
      : bffPodSpec({ [list]: [extraContainer(rest)] });
  const at = `spec.template.spec.${list}[${index}](extra)`;
  return [
    {
      name: `${list} envFrom configMapRef`,
      target: 'ConfigMap',
      podSpec: (ref) => podSpec({ envFrom: [fromConfigMap(ref)] }),
      where: `${at}.envFrom[0].configMapRef`,
    },
    {
      name: `${list} envFrom secretRef`,
      target: 'Secret',
      podSpec: (ref) => podSpec({ envFrom: [fromSecret(ref)] }),
      where: `${at}.envFrom[0].secretRef`,
    },
    {
      name: `${list} env valueFrom configMapKeyRef`,
      target: 'ConfigMap',
      podSpec: (ref) => podSpec({ env: [{ name: 'A', valueFrom: { configMapKeyRef: { name: ref, key: 'A' } } }] }),
      where: `${at}.env[0].valueFrom.configMapKeyRef`,
    },
    {
      name: `${list} env valueFrom secretKeyRef`,
      target: 'Secret',
      podSpec: (ref) => podSpec({ env: [{ name: 'A', valueFrom: { secretKeyRef: { name: ref, key: 'A' } } }] }),
      where: `${at}.env[0].valueFrom.secretKeyRef`,
    },
  ];
};
const podPlaces: Place[] = [
  {
    name: 'volume configMap.name',
    target: 'ConfigMap',
    podSpec: (ref) => bffPodSpec({ volumes: [tmpVolume, { name: 'extra', configMap: { name: ref } }] }),
    where: 'spec.template.spec.volumes[1].configMap',
  },
  {
    name: 'volume secret.secretName',
    target: 'Secret',
    podSpec: (ref) => bffPodSpec({ volumes: [tmpVolume, { name: 'extra', secret: { secretName: ref } }] }),
    where: 'spec.template.spec.volumes[1].secret',
  },
  {
    name: 'projected configMap.name',
    target: 'ConfigMap',
    podSpec: (ref) =>
      bffPodSpec({ volumes: [tmpVolume, { name: 'extra', projected: { sources: [{ configMap: { name: ref } }] } }] }),
    where: 'spec.template.spec.volumes[1].projected.sources[0].configMap',
  },
  {
    name: 'projected secret.name',
    target: 'Secret',
    podSpec: (ref) =>
      bffPodSpec({ volumes: [tmpVolume, { name: 'extra', projected: { sources: [{ secret: { name: ref } }] } }] }),
    where: 'spec.template.spec.volumes[1].projected.sources[0].secret',
  },
  {
    name: 'imagePullSecrets',
    target: 'Secret',
    podSpec: (ref) => bffPodSpec({ imagePullSecrets: [{ name: ref }] }),
    where: 'spec.template.spec.imagePullSecrets[0]',
  },
];
const places: Place[] = [...containerPlaces('containers', 1), ...containerPlaces('initContainers', 0), ...podPlaces];

describe('참조 위치마다 대상이 있으면 통과, 없으면 그 위치만 오류', () => {
  const extraTarget = (target: Target) => (target === 'ConfigMap' ? configMap('extra-config') : secret('extra-config'));

  test.each(places.map((place) => [place.name, place] as const))('%s: 있으면 통과', (_, { target, podSpec }) => {
    expectPassed(run(render({ workloads: [bff(podSpec('extra-config')), migrate, web], extra: [extraTarget(target)] })));
  });

  test.each(places.map((place) => [place.name, place] as const))('%s: 없으면 오류', (_, { target, podSpec, where }) => {
    expectErrors(run(render({ workloads: [bff(podSpec('extra-config')), migrate, web] })), [
      missing('Deployment tooday/bff', where, target, 'extra-config'),
    ]);
  });

  test.each(places.map((place) => [place.name, place] as const))('%s: 다른 종류 대상으로는 풀리지 않는다', (_, place) => {
    const other: Target = place.target === 'ConfigMap' ? 'Secret' : 'ConfigMap';
    expectErrors(run(render({ workloads: [bff(place.podSpec('extra-config')), migrate, web], extra: [extraTarget(other)] })), [
      missing('Deployment tooday/bff', place.where, place.target, 'extra-config'),
    ]);
  });
});

describe('워크로드 종류마다 자기 파드 spec 경로에서 읽는다', () => {
  const nested = (path: readonly string[], podSpec: Resource): Resource =>
    path.reduceRight<Resource>((inner, key) => ({ [key]: inner }), podSpec);
  const podSpec = { containers: [container('app', { envFrom: [fromConfigMap('absent')] })] };

  test.each([
    ['apps/v1', 'Deployment', ['spec', 'template', 'spec']],
    ['apps/v1', 'ReplicaSet', ['spec', 'template', 'spec']],
    ['apps/v1', 'StatefulSet', ['spec', 'template', 'spec']],
    ['apps/v1', 'DaemonSet', ['spec', 'template', 'spec']],
    ['batch/v1', 'Job', ['spec', 'template', 'spec']],
    ['batch/v1', 'CronJob', ['spec', 'jobTemplate', 'spec', 'template', 'spec']],
    ['v1', 'Pod', ['spec']],
    ['v1', 'ReplicationController', ['spec', 'template', 'spec']],
  ])('%s %s', (apiVersion, kind, path) => {
    const workload = { apiVersion, kind, metadata: { name: 'w', namespace: 'tooday' }, ...nested(path, podSpec) };
    expectErrors(run(render({ extra: [workload] })), [
      missing(`${kind} tooday/w`, `${path.join('.')}.containers[0](app).envFrom[0].configMapRef`, 'ConfigMap', 'absent'),
    ]);
  });

  test.each([
    ['spec 없음', {}],
    ['spec.template.spec가 배열', podTemplate([] as unknown as Resource)],
  ])('파드 spec 경로가 객체가 아니면 오류: %s', (_, rest) => {
    expectErrors(run(render({ extra: [resource('apps/v1', 'Deployment', 'w', rest)] })), [
      'Deployment tooday/w: spec.template.spec가 객체여야 한다',
    ]);
  });
});

const unknownKey = (where: string, type: string, key: string) =>
  `Deployment tooday/bff: ${where}.${key}: 쿠버네티스 ${kubernetesVersion} ${type}에 없는 키다(kubernetes ${tag} api/openapi-spec/v3/api__v1_openapi.json) — API 서버는 모르는 필드를 버리거나 거부한다`;
const podWhere = 'spec.template.spec';

describe('파드 spec 키는 OpenAPI PodSpec properties 안에 있어야 한다', () => {
  test.each(fixturePodSpecKeys.map((key) => [key]))('%s는 통과', (key) => {
    expectPassed(run(render({ workloads: [bff(bffPodSpec({ [key]: [] })), migrate, web] })));
  });

  test.each([
    ['빈 키', ''],
    ['앞 공백', ' volumes'],
    ['끝 공백', 'volumes '],
    ['대문자 시작', 'Volumes'],
    ['소문자로만', 'imagepullsecrets'],
    ['길이가 같은 대소문자 차이', 'hostIpc'],
    ['properties에 없는 키 hostnameOverride', 'hostnameOverride'],
    ['Container 키', 'image'],
  ])('%s', (_, key) => {
    expectErrors(run(render({ workloads: [bff(bffPodSpec({ [key]: [] })), migrate, web] })), [
      unknownKey(podWhere, 'PodSpec', key),
    ]);
  });
});

describe('컨테이너 키는 OpenAPI Container properties 안에 있어야 한다', () => {
  const inList = (list: 'containers' | 'initContainers', extra: Resource) =>
    list === 'containers'
      ? bffPodSpec({ containers: [container('bff', { envFrom: bffEnvFrom, ...extra })] })
      : bffPodSpec({ initContainers: [container('init', extra)] });
  const listWhere = (list: 'containers' | 'initContainers') =>
    list === 'containers' ? bffWhere : `${podWhere}.initContainers[0](init)`;
  const lists = [['containers'], ['initContainers']] as const;

  describe.each(lists)('%s', (list) => {
    test.each(fixtureContainerKeys.map((key) => [key]))('%s는 통과', (key) => {
      expectPassed(run(render({ workloads: [bff(inList(list, { [key]: [] })), migrate, web] })));
    });

    test.each([
      ['빈 키', ''],
      ['앞 공백', ' image'],
      ['끝 공백', 'image '],
      ['대문자 시작', 'Image'],
      ['소문자로만', 'envfrom'],
      ['길이가 같은 대소문자 차이', 'TTY'],
      ['properties에 없는 키 restartPolicyRules', 'restartPolicyRules'],
      ['PodSpec 키 hostNetwork', 'hostNetwork'],
      ['EphemeralContainer 키 targetContainerName', 'targetContainerName'],
    ])('%s', (_, key) => {
      expectErrors(run(render({ workloads: [bff(inList(list, { [key]: [] })), migrate, web] })), [
        unknownKey(listWhere(list), 'Container', key),
      ]);
    });
  });
});

describe('ephemeralContainers는 없거나 빈 배열이어야 한다', () => {
  test.each([
    ['없음', {}],
    ['빈 배열', { ephemeralContainers: [] }],
  ])('%s는 통과', (_, rest) => {
    expectPassed(run(render({ workloads: [bff(bffPodSpec(rest)), migrate, web] })));
  });

  const rejected = (count: number) =>
    `Deployment tooday/bff: ${podWhere}.ephemeralContainers가 비어 있어야 한다(지금: ${count}개) — 쿠버네티스 ${kubernetesVersion}은 파드 템플릿 검증이나 ` +
    '파드 생성 검증에서 비지 않은 ephemeralContainers를 거부하고, 임시 컨테이너는 실행 중인 파드의 ephemeralcontainers 하위 리소스로만 붙는다';
  test.each([
    ['빈 객체 하나', [{}], 1],
    ['이름·이미지가 있는 항목', [container('debug')], 1],
    ['렌더에 없는 Secret을 참조하는 항목', [container('debug', { envFrom: [fromSecret('absent')] })], 1],
    ['항목 둘', [container('a'), container('b')], 2],
  ])('%s는 오류', (_, ephemeralContainers, count) => {
    expectErrors(run(render({ workloads: [bff(bffPodSpec({ ephemeralContainers })), migrate, web] })), [rejected(count)]);
  });

  test.each([
    ['null', null],
    ['객체', {}],
    ['문자열', 'debug'],
  ])('%s는 형태 오류', (_, ephemeralContainers) => {
    expectErrors(run(render({ workloads: [bff(bffPodSpec({ ephemeralContainers })), migrate, web] })), [
      `Deployment tooday/bff: ${podWhere}.ephemeralContainers가 배열이어야 한다(지금: ${JSON.stringify(ephemeralContainers)})`,
    ]);
  });
});

describe('모르는 것은 거부한다', () => {
  const kinds =
    '(워크로드: apps/v1 Deployment, apps/v1 ReplicaSet, apps/v1 StatefulSet, apps/v1 DaemonSet, batch/v1 Job, batch/v1 CronJob, v1 Pod, v1 ReplicationController / ' +
    '파드를 만들지 않는 종류: v1 Namespace, v1 Service, v1 ConfigMap, v1 Secret, external-secrets.io/v1 ExternalSecret, autoscaling/v2 HorizontalPodAutoscaler, ' +
    'policy/v1 PodDisruptionBudget, networking.k8s.io/v1 NetworkPolicy, networking.k8s.io/v1 Ingress)';

  test.each([
    ['argoproj.io/v1alpha1', 'Rollout'],
    ['v1', 'ServiceAccount'],
    ['extensions/v1beta1', 'Deployment'],
    ['batch/v1beta1', 'CronJob'],
    ['v2', 'ConfigMap'],
    ['external-secrets.io/v1beta1', 'ExternalSecret'],
  ])('종류 %s %s', (apiVersion, kind) => {
    expectErrors(run(render({ extra: [resource(apiVersion, kind, 'extra', podTemplate(bffPodSpec()))] })), [
      `${kind} tooday/extra: ${apiVersion} ${kind}는 파드를 만드는지 정해지지 않았다${kinds} — ${widen}`,
    ]);
  });

  const volumeAllowed = 'name, configMap, secret, projected, emptyDir, downwardAPI';
  test.each([
    ['persistentVolumeClaim', { claimName: 'data' }],
    ['csi', { driver: 'secrets-store.csi.k8s.io', nodePublishSecretRef: { name: 'bff-secrets' } }],
    ['hostPath', { path: '/' }],
  ])('볼륨 원천 %s', (key, value) => {
    expectErrors(
      run(render({ workloads: [bff(bffPodSpec({ volumes: [tmpVolume, { name: 'extra', [key]: value }] })), migrate, web] })),
      [
        `Deployment tooday/bff: spec.template.spec.volumes[1].${key}: 설정·비밀을 참조하는지 정해지지 않은 키다(허용: ${volumeAllowed}) — ${widen}`,
      ],
    );
  });

  test('projected 원천 clusterTrustBundle', () => {
    const volume = { name: 'extra', projected: { sources: [{ clusterTrustBundle: { name: 'ca', path: 'ca.pem' } }] } };
    expectErrors(run(render({ workloads: [bff(bffPodSpec({ volumes: [tmpVolume, volume] })), migrate, web] })), [
      'Deployment tooday/bff: spec.template.spec.volumes[1].projected.sources[0].clusterTrustBundle: 설정·비밀을 참조하는지 정해지지 않은 키다' +
        `(허용: configMap, secret, downwardAPI, serviceAccountToken) — ${widen}`,
    ]);
  });

  test('valueFrom fileKeyRef', () => {
    const env = [{ name: 'A', valueFrom: { fileKeyRef: { volumeName: 'tmp', path: 'a.env', key: 'A' } } }];
    expectErrors(
      run(
        render({ workloads: [bff(bffPodSpec({ containers: [container('bff', { envFrom: bffEnvFrom, env })] })), migrate, web] }),
      ),
      [
        `Deployment tooday/bff: ${bffWhere}.env[0].valueFrom.fileKeyRef: 설정·비밀을 참조하는지 정해지지 않은 키다` +
          `(허용: configMapKeyRef, secretKeyRef, fieldRef, resourceFieldRef) — ${widen}`,
      ],
    );
  });

  test('envFrom 모르는 키', () => {
    expectErrors(
      run(render({ workloads: [bffWithEnvFrom([...bffEnvFrom, { secretKeyRef: { name: 'bff-secrets' } }]), migrate, web] })),
      [
        `Deployment tooday/bff: ${bffWhere}.envFrom[2].secretKeyRef: 설정·비밀을 참조하는지 정해지지 않은 키다(허용: configMapRef, secretRef, prefix) — ${widen}`,
      ],
    );
  });
});

describe('모양', () => {
  test.each([
    [
      'envFrom이 배열 아님',
      { containers: [container('bff', { envFrom: fromConfigMap('bff-config-5h7k9') })] },
      `${bffWhere}.envFrom가 배열이어야 한다(지금: {"configMapRef":{"name":"bff-config-5h7k9"}})`,
    ],
    [
      'envFrom 항목이 객체 아님',
      { containers: [container('bff', { envFrom: ['bff-config-5h7k9'] })] },
      `${bffWhere}.envFrom[0]가 객체여야 한다(지금: "bff-config-5h7k9")`,
    ],
    ['env가 배열 아님', { containers: [container('bff', { env: {} })] }, `${bffWhere}.env가 배열이어야 한다(지금: {})`],
    [
      'valueFrom이 객체 아님',
      { containers: [container('bff', { env: [{ name: 'A', valueFrom: 'x' }] })] },
      `${bffWhere}.env[0].valueFrom가 객체여야 한다(지금: "x")`,
    ],
    [
      'containers가 배열 아님',
      { containers: container('bff') },
      'spec.template.spec.containers가 배열이어야 한다(지금: {"name":"bff","image":"tooday-bff"})',
    ],
    [
      'volumes가 배열 아님',
      { volumes: tmpVolume },
      'spec.template.spec.volumes가 배열이어야 한다(지금: {"name":"tmp","emptyDir":{}})',
    ],
    [
      'imagePullSecrets가 배열 아님',
      { imagePullSecrets: { name: 'pull' } },
      'spec.template.spec.imagePullSecrets가 배열이어야 한다(지금: {"name":"pull"})',
    ],
    [
      'imagePullSecrets 항목이 문자열',
      { imagePullSecrets: ['pull'] },
      'spec.template.spec.imagePullSecrets[0]가 객체여야 한다(지금: "pull")',
    ],
    [
      'projected가 객체 아님',
      { volumes: [{ name: 'extra', projected: [] }] },
      'spec.template.spec.volumes[0].projected가 객체여야 한다(지금: [])',
    ],
    [
      'configMapRef가 객체 아님',
      { containers: [container('bff', { envFrom: [{ configMapRef: 'bff-config-5h7k9' }] })] },
      `${bffWhere}.envFrom[0].configMapRef가 객체여야 한다(지금: "bff-config-5h7k9")`,
    ],
    [
      'name 없음',
      { containers: [container('bff', { envFrom: [{ configMapRef: {} }] })] },
      `${bffWhere}.envFrom[0].configMapRef.name가 비어 있지 않은 문자열이어야 한다(지금: 없음)`,
    ],
    [
      'name이 숫자',
      { containers: [container('bff', { envFrom: [fromConfigMap(5)] })] },
      `${bffWhere}.envFrom[0].configMapRef.name가 비어 있지 않은 문자열이어야 한다(지금: 5)`,
    ],
    [
      'name이 빈 문자열',
      { containers: [container('bff', { envFrom: [fromConfigMap('')] })] },
      `${bffWhere}.envFrom[0].configMapRef.name가 비어 있지 않은 문자열이어야 한다(지금: "")`,
    ],
    [
      'secret 볼륨이 name만 있음',
      { volumes: [{ name: 'extra', secret: { name: 'bff-secrets' } }] },
      'spec.template.spec.volumes[0].secret.secretName가 비어 있지 않은 문자열이어야 한다(지금: 없음)',
    ],
  ])('%s', (_, podSpec, message) => {
    expectErrors(run(render({ workloads: [bff(bffPodSpec(podSpec)), migrate, web] })), [`Deployment tooday/bff: ${message}`]);
  });

  test('워크로드가 없다', () => {
    expectErrors(run(render({ workloads: [] })), [
      '렌더에 파드 템플릿이 없다(워크로드: apps/v1 Deployment, apps/v1 ReplicaSet, apps/v1 StatefulSet, apps/v1 DaemonSet, batch/v1 Job, batch/v1 CronJob, v1 Pod, v1 ReplicationController)',
    ]);
  });
});

describe('오류를 모두 모은다', () => {
  test('둘째 워크로드만 나쁘다', () => {
    const badWeb = deployment('web', { containers: [container('web', { envFrom: [fromConfigMap('web-config')] })] });
    expectErrors(run(render({ workloads: [bff(), migrate, badWeb] })), [
      missing(
        'Deployment tooday/web',
        'spec.template.spec.containers[0](web).envFrom[0].configMapRef',
        'ConfigMap',
        'web-config',
      ),
    ]);
  });

  test('나쁜 참조 셋이 오류 세 줄', () => {
    const podSpec = bffPodSpec({
      containers: [container('bff', { envFrom: [fromConfigMap('a'), fromSecret('b')] })],
      imagePullSecrets: [{ name: 'c' }],
    });
    expectErrors(run(render({ workloads: [bff(podSpec), migrate, web] })), [
      missingInBff('envFrom[0].configMapRef', 'ConfigMap', 'a'),
      missingInBff('envFrom[1].secretRef', 'Secret', 'b'),
      missing('Deployment tooday/bff', 'spec.template.spec.imagePullSecrets[0]', 'Secret', 'c'),
    ]);
  });
});

describe('입력', () => {
  test('인자가 없다', () => {
    const result = Bun.spawnSync([process.execPath, script]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain('::error::렌더한 매니페스트(kustomize build 출력) 파일 경로를 인자로 준다');
  });

  test('OpenAPI 인자가 없다', () => {
    const result = Bun.spawnSync([process.execPath, script, join(workDir, 'rendered.yaml')]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toBe(
      '::error::쿠버네티스 OpenAPI 문서(fetch-kubernetes-openapi.ts 출력) 파일 경로를 둘째 인자로 준다\n',
    );
  });

  test('YAML로 읽을 수 없다', () => {
    const file = join(workDir, 'broken.yaml');
    writeFileSync(file, 'metadata: [');
    const result = Bun.spawnSync([process.execPath, script, file, openApi]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain(`::error file=${file}::YAML로 읽을 수 없다`);
  });

  const runWithOpenApi = (content: string) => {
    const file = openApiFile(content);
    const result = Bun.spawnSync([process.execPath, script, join(workDir, 'rendered.yaml'), file]);
    return { exitCode: result.exitCode, stdout: result.stdout.toString(), file };
  };

  test('OpenAPI를 JSON으로 읽을 수 없다', () => {
    const { exitCode, stdout, file } = runWithOpenApi('{"components": {');
    expect(exitCode).toBe(1);
    expect(stdout).toStartWith(`::error file=${file}::JSON으로 읽을 수 없다`);
  });

  test('OpenAPI에 PodSpec·Container 스키마가 없으면 둘 다 오류이고 렌더를 읽지 않는다', () => {
    const { exitCode, stdout, file } = runWithOpenApi(JSON.stringify({ components: { schemas: {} } }));
    expect(exitCode).toBe(1);
    expect(stdout).toBe(
      `::error file=${file}::components.schemas["io.k8s.api.core.v1.PodSpec"]가 객체여야 한다(지금: 없음)\n` +
        `::error file=${file}::components.schemas["io.k8s.api.core.v1.Container"]가 객체여야 한다(지금: 없음)\n`,
    );
  });
});

describe('CI 연결', () => {
  test('checks job은 렌더 뒤에 테스트 단계, OpenAPI 받기 단계, 검사 단계를 차례로 둔다', () => {
    const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as {
      jobs: { checks: { steps: { run?: string }[] } };
    };
    const runs = workflow.jobs.checks.steps.map(({ run }) => run?.trim() ?? '');
    const renderStep = runs.indexOf('kustomize build deploy/k8s/overlays/production > "$RUNNER_TEMP/production.yaml"');
    const testStep = runs.indexOf('bun test ./scripts/ci/check-workload-config-references.test.ts');
    const fetchStep = runs.indexOf('bun scripts/ci/fetch-kubernetes-openapi.ts "$RUNNER_TEMP/kubernetes-openapi.json"');
    const checkStep = runs.indexOf(
      'bun scripts/ci/check-workload-config-references.ts "$RUNNER_TEMP/production.yaml" "$RUNNER_TEMP/kubernetes-openapi.json"',
    );
    expect(renderStep).toBeGreaterThanOrEqual(0);
    expect(testStep).toBeGreaterThan(renderStep);
    expect(fetchStep).toBeGreaterThan(testStep);
    expect(checkStep).toBeGreaterThan(fetchStep);
  });
});
