import { parseStringMap } from './alb-annotation.ts';
import { type Fields, fields, metadataOf, readResources, renderedManifestArgument } from './rendered-manifest.ts';

const annotation = 'alb.ingress.kubernetes.io/load-balancer-attributes';
const required: ReadonlyArray<readonly [string, string]> = [
  ['routing.http.desync_mitigation_mode', 'strictest'],
  ['routing.http.drop_invalid_header_fields.enabled', 'true'],
  ['access_logs.s3.enabled', 'true'],
];
const requiredNonEmpty: readonly string[] = ['access_logs.s3.bucket'];
const overridingKinds: readonly string[] = ['IngressClass', 'IngressClassParams'];

const nameOf = (resource: Fields): string => {
  const { namespace, name } = metadataOf(resource);
  return namespace === undefined ? String(name) : `${String(namespace)}/${String(name)}`;
};

const attributeErrors = (raw: unknown): string[] => {
  const { entries, malformed, trailingComma } = parseStringMap(typeof raw === 'string' ? raw : '');
  const keys = entries.map(({ key }) => key);
  const duplicates = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
  const values = new Map(entries.map(({ key, value }) => [key, value]));
  return [
    ...malformed.map((item) => `${annotation}에 키=값 형식이 아닌 항목 "${item}"가 있다`),
    ...(trailingComma ? [`${annotation} 값이 쉼표로 끝난다 — 컨트롤러는 그 쉼표를 마지막 값에 붙여 보낸다`] : []),
    ...duplicates.map((key) => `${annotation}에 ${key}가 두 번 이상 있다 — 컨트롤러는 뒤 값을 써서 앞 값이 가려진다`),
    ...required
      .filter(([key, expected]) => values.get(key) !== expected)
      .map(([key, expected]) => `${annotation}에 ${key}=${expected}가 있어야 한다(지금: ${values.get(key) ?? '없음'})`),
    ...requiredNonEmpty
      .filter((key) => !values.get(key))
      .map((key) => `${annotation}에 ${key}가 비어 있지 않은 값으로 있어야 한다(지금: ${values.has(key) ? '빈 값' : '없음'})`),
  ];
};

const input = renderedManifestArgument();

try {
  const resources = readResources(input);
  const overriding = resources.filter((resource) => overridingKinds.includes(String(resource.kind)));
  if (overriding.length > 0) {
    throw new Error(
      `렌더 결과에 ${overriding.map((resource) => `${String(resource.kind)} ${nameOf(resource)}`).join(', ')}가 있다 — ` +
        'IngressClassParams의 loadBalancerAttributes는 주석보다 우선하는데 어느 Ingress에 걸리는지 렌더 결과만으로 확정할 수 없다. 검사를 넓히는 변경이 먼저 필요하다',
    );
  }
  const ingresses = resources.filter((resource) => resource.kind === 'Ingress');
  if (ingresses.length === 0) throw new Error('렌더 결과에 Ingress가 없다');

  const errors = ingresses.flatMap((ingress) =>
    attributeErrors(fields(metadataOf(ingress).annotations)?.[annotation]).map((error) => `Ingress ${nameOf(ingress)}: ${error}`),
  );
  if (errors.length > 0) {
    for (const error of errors) console.log(`::error file=${input}::${error}`);
    process.exit(1);
  }
  console.log(
    `${input}: Ingress ${ingresses.map(nameOf).join(', ')}의 ALB 속성에 ` +
      `${required.map(([key, expected]) => `${key}=${expected}`).join(', ')}와 값이 있는 ${requiredNonEmpty.join(', ')}가 있다`,
  );
} catch (error) {
  console.log(`::error file=${input}::${(error as Error).message}`);
  process.exit(1);
}
