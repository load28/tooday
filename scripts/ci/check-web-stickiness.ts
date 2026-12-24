import { readAttributes } from './alb-annotation.ts';
import { type Fields, fields, isKind, metadataOf, nameOf, readResources, renderedManifestArgument } from './rendered-manifest.ts';

const attributesAnnotation = 'alb.ingress.kubernetes.io/target-group-attributes';
const targetTypeAnnotation = 'alb.ingress.kubernetes.io/target-type';
const stickyService = 'web';
const stickinessSwitch = 'stickiness.enabled';
const stickinessOn: Readonly<Record<string, string>> = {
  [stickinessSwitch]: 'true',
  'stickiness.type': 'lb_cookie',
  'stickiness.lb_cookie.duration_seconds': '60',
};
const stickinessOff: Readonly<Record<string, string>> = { [stickinessSwitch]: 'false' };
const awsDefaults: Readonly<Record<string, string>> = { [stickinessSwitch]: 'false' };

const annotationsOf = (resource: Fields): Fields => fields(metadataOf(resource).annotations) ?? {};
const listOf = (value: unknown): Fields[] => (Array.isArray(value) ? value.map((item) => fields(item) ?? {}) : []);

const backendServiceNames = (ingress: Fields): string[] => {
  const spec = fields(ingress.spec);
  const paths = listOf(spec?.rules).flatMap((rule) => listOf(fields(rule.http)?.paths));
  const backends = [spec?.defaultBackend, ...paths.map((path) => path.backend)].filter((backend) => backend !== undefined);
  return [...new Set(backends.map((backend) => String(fields(fields(backend)?.service)?.name)))];
};

const serviceOf = (ingress: Fields, name: string, resources: readonly Fields[]): Fields => {
  const { namespace } = metadataOf(ingress);
  const service = resources.find(
    (resource) =>
      isKind(resource, { apiVersion: 'v1', kind: 'Service' }) &&
      metadataOf(resource).name === name &&
      metadataOf(resource).namespace === namespace,
  );
  if (service === undefined) throw new Error(`Ingress ${nameOf(ingress)}가 가리키는 Service ${name}이 렌더 결과에 없다`);
  return service;
};

const targetGroupErrors = (ingress: Fields, service: Fields): string[] => {
  const sticky = metadataOf(service).name === stickyService;
  const applied = { ...annotationsOf(ingress), ...annotationsOf(service) };
  const { values, errors } = readAttributes(attributesAnnotation, applied[attributesAnnotation]);
  const ingressAttributes = readAttributes(attributesAnnotation, annotationsOf(ingress)[attributesAnnotation]).values;
  const expected = { ...Object.fromEntries(ingressAttributes), ...(sticky ? stickinessOn : stickinessOff) };
  const targetType = applied[targetTypeAnnotation];
  return [
    ...errors,
    ...Object.entries(expected)
      .map(([key, value]) => ({ key, value, actual: values.get(key) ?? awsDefaults[key] }))
      .filter(({ value, actual }) => actual !== value)
      .map(({ key, value, actual }) => `${attributesAnnotation}의 ${key}가 ${value}여야 한다(지금: ${actual ?? '없음'})`),
    ...(sticky && targetType !== 'ip'
      ? [`고정 세션에는 ${targetTypeAnnotation}이 ip여야 한다(지금: ${String(targetType ?? '없음')})`]
      : []),
  ];
};

const input = renderedManifestArgument();

try {
  const resources = readResources(input);
  const targetGroups = resources
    .filter((resource) => isKind(resource, { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress' }))
    .flatMap((ingress) =>
      backendServiceNames(ingress).map((name) => ({ ingress, service: serviceOf(ingress, name, resources) })),
    );
  if (!targetGroups.some(({ service }) => metadataOf(service).name === stickyService)) {
    throw new Error(`Service ${stickyService}을 가리키는 Ingress가 렌더 결과에 없다`);
  }

  const errors = targetGroups.flatMap(({ ingress, service }) =>
    targetGroupErrors(ingress, service).map((error) => `Ingress ${nameOf(ingress)} → Service ${nameOf(service)}: ${error}`),
  );
  if (errors.length > 0) {
    for (const error of errors) console.log(`::error file=${input}::${error}`);
    process.exit(1);
  }
  const applied = Object.entries(stickinessOn).map(([key, value]) => `${key}=${value}`);
  console.log(
    `${input}: ALB 대상 그룹 ${targetGroups.length}개 중 Service ${stickyService}의 것만 고정 세션을 쓴다(${applied.join(', ')})`,
  );
} catch (error) {
  console.log(`::error file=${input}::${(error as Error).message}`);
  process.exit(1);
}
