import { type EgressPolicy, egressPolicies, podRoute, selectorMatcher } from './egress-routes.ts';
import { type Fields, fields, isKind, metadataOf, nameOf, readDirectory, readResources } from './rendered-manifest.ts';
import { workloads } from './workloads.ts';

type Pod = {
  readonly workload: string;
  readonly nameGroup: string;
  readonly namespace: unknown;
  readonly labels: Fields;
  readonly spec: Fields;
};

const dns = ['UDP', 'TCP'].map((protocol) => `Pod kubernetes.io/metadata.name=kube-system/k8s-app=kube-dns:53/${protocol}`);
const bff = 'Pod app.kubernetes.io/name=bff:3002/TCP';
const postgres = 'VPC 대역:5432/TCP';
const redis = 'VPC 대역:6379/TCP';

const allowedRoutes: Readonly<Record<string, readonly string[]>> = {
  'Deployment tooday/web': [...dns, bff],
  'Deployment tooday/bff': [...dns, postgres, redis],
  'Job tooday/bff-migrate': [...dns, postgres],
  'Job tooday/bff-owner-command-': [...dns, postgres],
};

const at = (resource: Fields, path: readonly string[]): Fields =>
  path.reduce<Fields>((value, key) => fields(value[key]) ?? {}, resource);

const items = (value: unknown): readonly Fields[] =>
  Array.isArray(value) ? value.map(fields).filter((item) => item !== undefined) : [];

const sorted = (routes: readonly string[]): readonly string[] => [...new Set(routes)].sort();
const shown = (routes: readonly string[]): string => routes.join(', ') || '없음';

const podsOf = (resource: Fields): readonly Pod[] => {
  const workload = workloads.find((candidate) => isKind(resource, candidate));
  if (workload === undefined) return [];
  const name = nameOf(resource);
  return [
    {
      workload: `${workload.kind} ${name}`,
      nameGroup: workload.kind === 'Pod' ? name.replace(/-[^-]*$/, '') : name,
      namespace: metadataOf(resource).namespace,
      labels: at(resource, [...workload.podSpecPath.slice(0, -1), 'metadata', 'labels']),
      spec: at(resource, workload.podSpecPath),
    },
  ];
};

const applies = (policy: EgressPolicy, pod: Pod): boolean => policy.namespace === pod.namespace && policy.selects(pod.labels);

const routesOf = (pod: Pod, policies: readonly EgressPolicy[]): readonly string[] => {
  const { spec } = pod;
  if (spec.hostNetwork !== undefined && spec.hostNetwork !== false) return ['노드의 네트워크(규칙이 걸리지 않을 수 있다)'];
  const applied = policies.filter((policy) => applies(policy, pod));
  return applied.length === 0 ? ['막는 규칙 없음'] : sorted(applied.flatMap(({ routes }) => routes));
};

const routeErrors = (pods: readonly Pod[], policies: readonly EgressPolicy[]): readonly string[] => [
  ...Object.keys(allowedRoutes)
    .filter((workload) => !pods.some((pod) => pod.workload === workload))
    .map((workload) => `${workload}: 표에 적은 워크로드가 없다`),
  ...pods.flatMap((pod) => {
    const allowed = sorted(allowedRoutes[pod.workload] ?? []);
    const actual = routesOf(pod, policies);
    const unlisted = actual.filter((route) => !allowed.includes(route));
    const missing = allowed.filter((route) => !actual.includes(route));
    if (unlisted.length === 0 && missing.length === 0) return [];
    return [
      `${pod.workload}: 나갈 수 있는 곳이 표와 같아야 한다(표에 없는 것: ${shown(unlisted)} / 표에서 빠진 것: ${shown(missing)})`,
    ];
  }),
];

const defaultErrors = (pods: readonly Pod[], policies: readonly EgressPolicy[]): readonly string[] =>
  [...new Set(pods.map(({ namespace }) => namespace))].flatMap((namespace) => {
    const actual = sorted(
      policies.filter((policy) => policy.everyPod && policy.namespace === namespace).flatMap(({ routes }) => routes),
    );
    if (Bun.deepEquals(actual, sorted(dns))) return [];
    return [`${String(namespace)}: 빈 podSelector로 모든 Pod를 고르는 규칙이 여는 곳은 DNS뿐이어야 한다(지금: ${shown(actual)})`];
  });

const unusedErrors = (pods: readonly Pod[], policies: readonly EgressPolicy[]): readonly string[] =>
  policies
    .filter((policy) => !pods.some((pod) => applies(policy, pod)))
    .map(
      ({ name }) =>
        `NetworkPolicy ${name}: 고르는 워크로드가 없다 — 이름표가 틀렸거나, 매니페스트에 없고 ` +
        '쿠버네티스가 Pod에 붙이는 이름표(pod-template-hash, job-name)를 고른다',
    );

const nameErrors = (pods: readonly Pod[]): readonly string[] =>
  pods
    .filter((pod) => pods.some((other) => other !== pod && other.nameGroup === pod.nameGroup))
    .map(
      ({ workload, nameGroup }) =>
        `${workload}: Pod 이름의 앞부분(${nameGroup})이 다른 워크로드와 겹친다 — VPC CNI는 이름의 마지막 - 앞이 같은 Pod에 같은 규칙을 건다`,
    );

const internalBffAddresses = ({ spec, namespace }: Pod, resources: readonly Fields[]): readonly unknown[] => {
  const configMaps = resources.filter(
    (resource) => isKind(resource, { apiVersion: 'v1', kind: 'ConfigMap' }) && metadataOf(resource).namespace === namespace,
  );
  return items(spec.containers).flatMap(({ env, envFrom }) => [
    ...configMaps
      .filter((configMap) =>
        items(envFrom).some((source) => Bun.deepEquals(source, { configMapRef: { name: metadataOf(configMap).name } })),
      )
      .map((configMap) => at(configMap, ['data']).BFF_INTERNAL_URL)
      .filter((address) => address !== undefined),
    ...items(env)
      .filter(({ name }) => name === 'BFF_INTERNAL_URL')
      .map(({ value }) => value),
  ]);
};

const internalBffErrors = (web: Pod, resources: readonly Fields[], pods: readonly Pod[]): readonly string[] => {
  const { namespace } = web;
  const addresses = internalBffAddresses(web, resources);
  if (addresses.length !== 1) return [`${web.workload}: BFF_INTERNAL_URL을 한 곳에서 받아야 한다(지금: ${addresses.length}곳)`];
  return addresses.map(String).flatMap((address) => {
    const { protocol, hostname, port: urlPort } = new URL(address);
    const port = Number(urlPort || 80);
    const service = resources
      .filter((resource) => isKind(resource, { apiVersion: 'v1', kind: 'Service' }))
      .find((resource) => metadataOf(resource).namespace === namespace && metadataOf(resource).name === hostname);
    const { selector: matchLabels = {}, ports } = at(service ?? {}, ['spec']);
    const selects = selectorMatcher({ matchLabels }, `Service ${hostname} spec.selector`);
    const targetPort = items(ports)
      .filter((entry) => entry.port === port)
      .map((entry) => entry.targetPort ?? port)[0];
    const containerPorts = pods
      .filter((pod) => pod.namespace === namespace && selects(pod.labels))
      .flatMap(({ spec }) => items(spec.containers).flatMap((container) => items(container.ports)));
    const reached = containerPorts.find(({ name, containerPort }) => targetPort === name || targetPort === containerPort);
    if (protocol === 'http:' && reached?.containerPort === port && podRoute({ matchLabels }, `${port}/TCP`) === bff) return [];
    return [
      `BFF_INTERNAL_URL ${address}: http 주소의 Service가 ${bff}로 이어지고, Service의 포트와 컨테이너의 포트가 같아야 한다` +
        `(지금: Service ${service === undefined ? '없음' : nameOf(service)}, 컨테이너 포트 ${String(reached?.containerPort ?? '없음')})`,
    ];
  });
};

const [rendered, operations] = process.argv.slice(2);
if (rendered === undefined || operations === undefined) {
  console.log('::error::렌더한 매니페스트와, overlay 밖에서 만드는 워크로드의 폴더(deploy/k8s/operations)를 인자로 준다');
  process.exit(1);
}

try {
  const deployed = readResources(rendered);
  const policies = egressPolicies(deployed);
  const pods = [...deployed, ...readDirectory(operations)].flatMap(podsOf);
  const errors = [
    ...defaultErrors(pods, policies),
    ...routeErrors(pods, policies),
    ...unusedErrors(pods, policies),
    ...nameErrors(pods),
    ...pods
      .filter(({ workload }) => workload === 'Deployment tooday/web')
      .flatMap((web) => internalBffErrors(web, deployed, pods)),
  ];
  for (const error of errors) console.log(`::error file=${rendered}::${error}`);
  if (errors.length > 0) process.exit(1);
  console.log(
    `${rendered}: 워크로드 ${pods.length}개(${pods.map(({ workload }) => workload).join(', ')})가 정해 둔 곳에만 나간다`,
  );
} catch (error) {
  console.log(`::error file=${rendered}::${(error as Error).message}`);
  process.exit(1);
}
