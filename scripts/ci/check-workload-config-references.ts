import { readFileSync } from 'node:fs';
import { unexpectedKeys, widen } from './argocd-application.ts';
import { openApiSource, type PodSchema, readPodSchema } from './kubernetes-openapi.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';
import {
  type Fields,
  fields,
  isKind,
  metadataOf,
  nameOf,
  type ResourceKind,
  readResources,
  renderedManifestArgument,
} from './rendered-manifest.ts';
import { type Workload, workloads } from './workloads.ts';

type Target = 'ConfigMap' | 'Secret';
type Reference = { readonly target: Target; readonly name: string; readonly where: string };
type Found = { readonly references: readonly Reference[]; readonly errors: readonly string[] };
type Template = { readonly label: string; readonly namespace: unknown; readonly references: readonly Reference[] };

const configMapKind: ResourceKind = { apiVersion: 'v1', kind: 'ConfigMap' };
const secretKind: ResourceKind = { apiVersion: 'v1', kind: 'Secret' };
const externalSecretKind: ResourceKind = { apiVersion: 'external-secrets.io/v1', kind: 'ExternalSecret' };

const podlessKinds: readonly ResourceKind[] = [
  { apiVersion: 'v1', kind: 'Namespace' },
  { apiVersion: 'v1', kind: 'Service' },
  configMapKind,
  secretKind,
  externalSecretKind,
  { apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler' },
  { apiVersion: 'policy/v1', kind: 'PodDisruptionBudget' },
  { apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy' },
  { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress' },
];

const targetReasons: Record<Target, string> = {
  ConfigMap: '없는 ConfigMap을 가리키면 파드가 뜨지 않고, optional이면 설정이 말없이 빠진다',
  Secret: '없는 Secret을 가리키면 파드의 컨테이너가 하나도 뜨지 않고, optional이면 비밀이 말없이 빠진다',
};

const creatingPolicies: readonly unknown[] = [undefined, 'Owner', 'Orphan', 'CreateOrMerge'];
const nonCreatingPolicies: readonly unknown[] = ['Merge', 'None'];

const containerLists = ['containers', 'initContainers'];
const envFromKeys = ['configMapRef', 'secretRef', 'prefix'];
const valueFromKeys = ['configMapKeyRef', 'secretKeyRef', 'fieldRef', 'resourceFieldRef'];
const volumeSourceKeys = ['configMap', 'secret', 'projected', 'emptyDir', 'downwardAPI'];
const projectedSourceKeys = ['configMap', 'secret', 'downwardAPI', 'serviceAccountToken'];

const shown = (value: unknown): string => (value === undefined ? '없음' : JSON.stringify(value));
const kindList = (kinds: readonly ResourceKind[]): string =>
  kinds.map(({ apiVersion, kind }) => `${apiVersion} ${kind}`).join(', ');
const qualified = (namespace: unknown, name: string): string => (namespace === undefined ? name : `${String(namespace)}/${name}`);
const targetKey = (namespace: unknown, name: string): string => JSON.stringify([namespace ?? null, name]);

const none: Found = { references: [], errors: [] };
const failed = (error: string): Found => ({ references: [], errors: [error] });
const merged = (parts: readonly Found[]): Found => ({
  references: parts.flatMap(({ references }) => references),
  errors: parts.flatMap(({ errors }) => errors),
});

const keyErrors = (value: Fields, allowed: readonly string[], where: string): Found => ({
  references: [],
  errors: unexpectedKeys(value, allowed).map(
    (key) => `${where}.${key}: 설정·비밀을 참조하는지 정해지지 않은 키다(허용: ${allowed.join(', ')}) — ${widen}`,
  ),
});

const { kubernetesVersion } = kubernetesOpenApi;
const schemaSource = openApiSource(kubernetesOpenApi);

const schemaKeyErrors = (value: Fields, allowed: readonly string[], type: string, where: string): Found => ({
  references: [],
  errors: unexpectedKeys(value, allowed).map(
    (key) =>
      `${where}.${key}: 쿠버네티스 ${kubernetesVersion} ${type}에 없는 키다(${schemaSource}) — API 서버는 모르는 필드를 버리거나 거부한다`,
  ),
});

const listAt = (owner: Fields, key: string, where: string, each: (item: Fields, at: string) => Found): Found => {
  const value = owner[key];
  if (value === undefined) return none;
  if (!Array.isArray(value)) return failed(`${where}.${key}가 배열이어야 한다(지금: ${shown(value)})`);
  return merged(
    value.map((item, index) => {
      const at = `${where}.${key}[${index}]`;
      const entry = fields(item);
      return entry === undefined ? failed(`${at}가 객체여야 한다(지금: ${shown(item)})`) : each(entry, at);
    }),
  );
};

const referenceAt = (value: unknown, target: Target, nameKey: string, where: string): Found => {
  const source = fields(value);
  if (source === undefined) return failed(`${where}가 객체여야 한다(지금: ${shown(value)})`);
  const name = source[nameKey];
  if (typeof name !== 'string' || name === '') {
    return failed(`${where}.${nameKey}가 비어 있지 않은 문자열이어야 한다(지금: ${shown(name)})`);
  }
  return { references: [{ target, name, where }], errors: [] };
};

const optionalReference = (owner: Fields, key: string, target: Target, nameKey: string, where: string): Found =>
  owner[key] === undefined ? none : referenceAt(owner[key], target, nameKey, `${where}.${key}`);

const envFromReferences = (item: Fields, at: string): Found =>
  merged([
    keyErrors(item, envFromKeys, at),
    optionalReference(item, 'configMapRef', 'ConfigMap', 'name', at),
    optionalReference(item, 'secretRef', 'Secret', 'name', at),
  ]);

const envReferences = (item: Fields, at: string): Found => {
  if (item.valueFrom === undefined) return none;
  const valueFrom = fields(item.valueFrom);
  const where = `${at}.valueFrom`;
  if (valueFrom === undefined) return failed(`${where}가 객체여야 한다(지금: ${shown(item.valueFrom)})`);
  return merged([
    keyErrors(valueFrom, valueFromKeys, where),
    optionalReference(valueFrom, 'configMapKeyRef', 'ConfigMap', 'name', where),
    optionalReference(valueFrom, 'secretKeyRef', 'Secret', 'name', where),
  ]);
};

const containerReferences =
  (allowed: readonly string[]) =>
  (container: Fields, at: string): Found => {
    const where = `${at}(${String(container.name)})`;
    return merged([
      schemaKeyErrors(container, allowed, 'Container', where),
      listAt(container, 'envFrom', where, envFromReferences),
      listAt(container, 'env', where, envReferences),
    ]);
  };

const projectedSourceReferences = (source: Fields, at: string): Found =>
  merged([
    keyErrors(source, projectedSourceKeys, at),
    optionalReference(source, 'configMap', 'ConfigMap', 'name', at),
    optionalReference(source, 'secret', 'Secret', 'name', at),
  ]);

const projectedReferences = (volume: Fields, at: string): Found => {
  if (volume.projected === undefined) return none;
  const projected = fields(volume.projected);
  const where = `${at}.projected`;
  if (projected === undefined) return failed(`${where}가 객체여야 한다(지금: ${shown(volume.projected)})`);
  return listAt(projected, 'sources', where, projectedSourceReferences);
};

const volumeReferences = (volume: Fields, at: string): Found =>
  merged([
    keyErrors(volume, ['name', ...volumeSourceKeys], at),
    optionalReference(volume, 'configMap', 'ConfigMap', 'name', at),
    optionalReference(volume, 'secret', 'Secret', 'secretName', at),
    projectedReferences(volume, at),
  ]);

const ephemeralContainersErrors = (podSpec: Fields, where: string): Found => {
  const value = podSpec.ephemeralContainers;
  const at = `${where}.ephemeralContainers`;
  if (value === undefined) return none;
  if (!Array.isArray(value)) return failed(`${at}가 배열이어야 한다(지금: ${shown(value)})`);
  if (value.length === 0) return none;
  return failed(
    `${at}가 비어 있어야 한다(지금: ${value.length}개) — 쿠버네티스 ${kubernetesVersion}은 파드 템플릿 검증이나 파드 생성 검증에서 ` +
      '비지 않은 ephemeralContainers를 거부하고, 임시 컨테이너는 실행 중인 파드의 ephemeralcontainers 하위 리소스로만 붙는다',
  );
};

const podSpecReferences = (schema: PodSchema, podSpec: Fields, where: string): Found =>
  merged([
    schemaKeyErrors(podSpec, schema.podSpec, 'PodSpec', where),
    ephemeralContainersErrors(podSpec, where),
    ...containerLists.map((list) => listAt(podSpec, list, where, containerReferences(schema.container))),
    listAt(podSpec, 'volumes', where, volumeReferences),
    listAt(podSpec, 'imagePullSecrets', where, (item, at) => referenceAt(item, 'Secret', 'name', at)),
  ]);

const podSpecOf = (resource: Fields, { podSpecPath }: Workload): Fields | undefined =>
  podSpecPath.reduce<Fields | undefined>((owner, key) => (owner === undefined ? undefined : fields(owner[key])), resource);

type Classified = { readonly templates: readonly Template[]; readonly errors: readonly string[] };

const workloadTemplate = (schema: PodSchema, resource: Fields, workload: Workload): Classified => {
  const label = `${String(resource.kind)} ${nameOf(resource)}`;
  const where = workload.podSpecPath.join('.');
  const podSpec = podSpecOf(resource, workload);
  if (podSpec === undefined) return { templates: [], errors: [`${label}: ${where}가 객체여야 한다`] };
  const { references, errors } = podSpecReferences(schema, podSpec, where);
  return {
    templates: [{ label, namespace: metadataOf(resource).namespace, references }],
    errors: errors.map((error) => `${label}: ${error}`),
  };
};

const classify =
  (schema: PodSchema) =>
  (resource: Fields): Classified => {
    const workload = workloads.find((kind) => isKind(resource, kind));
    if (workload !== undefined) return workloadTemplate(schema, resource, workload);
    if (podlessKinds.some((kind) => isKind(resource, kind))) return { templates: [], errors: [] };
    return {
      templates: [],
      errors: [
        `${String(resource.kind)} ${nameOf(resource)}: ${String(resource.apiVersion)} ${String(resource.kind)}는 파드를 만드는지 정해지지 않았다` +
          `(워크로드: ${kindList(workloads)} / 파드를 만들지 않는 종류: ${kindList(podlessKinds)}) — ${widen}`,
      ],
    };
  };

type ManifestKind = { readonly kind: ResourceKind } | { readonly error: string };
type Product = { readonly kind: ResourceKind; readonly name: string };
type Produced = { readonly product: Product | undefined; readonly errors: readonly string[] };

const manifestKindOf = (manifest: unknown): ManifestKind => {
  if (manifest === undefined) return { kind: secretKind };
  const { apiVersion, kind } = fields(manifest) ?? {};
  if (typeof apiVersion === 'string' && apiVersion !== '' && typeof kind === 'string' && kind !== '') {
    return { kind: { apiVersion, kind } };
  }
  return { error: `spec.target.manifest가 apiVersion·kind가 비어 있지 않은 문자열인 객체여야 한다(지금: ${shown(manifest)})` };
};

const objectOrEmpty = (value: unknown): Fields | undefined => (value === undefined ? {} : fields(value));

const policyList = [...creatingPolicies, ...nonCreatingPolicies].filter((policy) => policy !== undefined).join('·');

const externalSecretProduct = (resource: Fields): Produced => {
  const spec = objectOrEmpty(resource.spec);
  if (spec === undefined) return { product: undefined, errors: [`spec이 객체여야 한다(지금: ${shown(resource.spec)})`] };
  const target = objectOrEmpty(spec.target);
  if (target === undefined) return { product: undefined, errors: [`spec.target이 객체여야 한다(지금: ${shown(spec.target)})`] };
  const name = target.name === undefined ? metadataOf(resource).name : target.name;
  const manifestKind = manifestKindOf(target.manifest);
  const policy = target.creationPolicy;
  const creates = creatingPolicies.includes(policy);
  const errors = [
    ...(typeof name === 'string' && name !== ''
      ? []
      : [`spec.target.name(없으면 metadata.name)이 비어 있지 않은 문자열이어야 한다(지금: ${shown(name)})`]),
    ...('error' in manifestKind ? [manifestKind.error] : []),
    ...(creates || nonCreatingPolicies.includes(policy)
      ? []
      : [`spec.target.creationPolicy 값이 정확히 ${policyList} 중 하나이거나 없어야 한다(지금: ${shown(policy)})`]),
  ];
  if (errors.length > 0 || !creates || typeof name !== 'string' || 'error' in manifestKind) return { product: undefined, errors };
  return { product: { kind: manifestKind.kind, name }, errors };
};

type Targets = Record<Target, Map<string, string>>;
type Collected = { readonly targets: Targets; readonly errors: readonly string[] };

const targetOf = ({ apiVersion, kind }: ResourceKind): Target | undefined =>
  apiVersion === 'v1' && (kind === 'ConfigMap' || kind === 'Secret') ? kind : undefined;

const collectTargets = (resources: readonly Fields[]): Collected => {
  const targets: Targets = { ConfigMap: new Map(), Secret: new Map() };
  const add = (kind: ResourceKind, namespace: unknown, name: unknown) => {
    const target = targetOf(kind);
    if (target !== undefined && typeof name === 'string') {
      targets[target].set(targetKey(namespace, name), qualified(namespace, name));
    }
  };
  const errors = resources.flatMap((resource) => {
    const { namespace, name } = metadataOf(resource);
    if (isKind(resource, configMapKind)) add(configMapKind, namespace, name);
    if (isKind(resource, secretKind)) add(secretKind, namespace, name);
    if (!isKind(resource, externalSecretKind)) return [];
    const { product, errors: productErrors } = externalSecretProduct(resource);
    if (product !== undefined) add(product.kind, namespace, product.name);
    return productErrors.map((error) => `ExternalSecret ${nameOf(resource)}: ${error}`);
  });
  return { targets, errors };
};

const unresolvedErrors = (templates: readonly Template[], targets: Targets): string[] =>
  templates.flatMap(({ label, namespace, references }) =>
    references
      .filter(({ target, name }) => !targets[target].has(targetKey(namespace, name)))
      .map(
        ({ target, name, where }) =>
          `${label}: ${where}가 가리키는 ${target} ${qualified(namespace, name)}이 렌더에 없다 — ${targetReasons[target]}`,
      ),
  );

const resolvedSummary = (templates: readonly Template[], targets: Targets): string => {
  const resolved = new Set(
    templates.flatMap(({ namespace, references }) =>
      references.map(({ target, name }) => `${target} ${targets[target].get(targetKey(namespace, name))}`),
    ),
  );
  return [...resolved].join(', ');
};

const podSchemaOf = (file: string): { readonly schema: PodSchema } | { readonly errors: readonly string[] } => {
  try {
    return readPodSchema(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    return { errors: [`JSON으로 읽을 수 없다: ${(error as Error).message}`] };
  }
};

const input = renderedManifestArgument();
const openApiInput = process.argv[3];
if (openApiInput === undefined) {
  console.log('::error::쿠버네티스 OpenAPI 문서(fetch-kubernetes-openapi.ts 출력) 파일 경로를 둘째 인자로 준다');
  process.exit(1);
}
const openApi = podSchemaOf(openApiInput);
if ('errors' in openApi) {
  for (const error of openApi.errors) console.log(`::error file=${openApiInput}::${error}`);
  process.exit(1);
}

try {
  const resources = readResources(input);
  const classified = resources.map(classify(openApi.schema));
  const templates = classified.flatMap(({ templates }) => templates);
  const { targets, errors: targetErrors } = collectTargets(resources);
  const errors = [
    ...classified.flatMap(({ errors }) => errors),
    ...(templates.length === 0 ? [`렌더에 파드 템플릿이 없다(워크로드: ${kindList(workloads)})`] : []),
    ...targetErrors,
    ...unresolvedErrors(templates, targets),
  ];
  if (errors.length > 0) {
    for (const error of errors) console.log(`::error file=${input}::${error}`);
    process.exit(1);
  }
  const references = templates.flatMap(({ references }) => references);
  console.log(
    `${input}: 리소스 ${resources.length}개 중 파드 템플릿 ${templates.length}개(${templates.map(({ label }) => label).join(', ')})의 ` +
      `키가 쿠버네티스 ${kubernetesVersion} 스키마(${schemaSource}) 안에 있고 설정·비밀 참조 ${references.length}개가 모두 렌더 안의 대상으로 풀린다 — ${resolvedSummary(templates, targets)}`,
  );
} catch (error) {
  console.log(`::error file=${input}::${(error as Error).message}`);
  process.exit(1);
}
