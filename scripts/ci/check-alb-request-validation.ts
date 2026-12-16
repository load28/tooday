import { readFileSync } from 'node:fs';

const annotation = 'alb.ingress.kubernetes.io/load-balancer-attributes';
const required: ReadonlyArray<readonly [string, string]> = [
  ['routing.http.desync_mitigation_mode', 'strictest'],
  ['routing.http.drop_invalid_header_fields.enabled', 'true'],
  ['access_logs.s3.enabled', 'true'],
];
const requiredNonEmpty: readonly string[] = ['access_logs.s3.bucket'];

const ingress = process.argv[2] ?? 'deploy/k8s/overlays/production/ingress.yaml';
const source = readFileSync(ingress, 'utf8');

const fail = (errors: readonly string[]): never => {
  for (const error of errors) console.log(`::error file=${ingress}::${error}`);
  process.exit(1);
};

const annotationKeyLine = /^\s*["']?alb\.ingress\.kubernetes\.io\/load-balancer-attributes["']?\s*:/;
const keyLines = source.split('\n').filter((line) => annotationKeyLine.test(line)).length;
if (keyLines !== 1) fail([`${annotation} 키가 정확히 한 줄이어야 한다(${keyLines}줄)`]);

const manifest = Bun.YAML.parse(source) as { metadata?: { annotations?: Record<string, unknown> } } | null;
const raw = manifest?.metadata?.annotations?.[annotation];
const entries = (typeof raw === 'string' ? raw.split(',') : []).map((entry) => {
  const [key = '', ...rest] = entry.split('=');
  return { entry, key: key.trim(), value: rest.join('=').trim(), hasSeparator: rest.length > 0 };
});
const malformed = entries.filter(({ key, hasSeparator }) => !hasSeparator || key === '');
const attributes = entries.map(({ key, value }) => [key, value] as const);

const keys = attributes.map(([key]) => key);
const duplicates = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
const values = new Map(attributes);
const errors = [
  ...malformed.map(({ entry }) => `${annotation}에 키=값 형식이 아닌 항목 "${entry}"가 있다`),
  ...duplicates.map((key) => `${annotation}에 ${key}가 두 번 이상 있다 — 컨트롤러는 뒤 값을 써서 앞 값이 가려진다`),
  ...required
    .filter(([key, expected]) => values.get(key) !== expected)
    .map(([key, expected]) => `${annotation}에 ${key}=${expected}가 있어야 한다(지금: ${values.get(key) ?? '없음'})`),
  ...requiredNonEmpty
    .filter((key) => !values.get(key))
    .map((key) => `${annotation}에 ${key}가 비어 있지 않은 값으로 있어야 한다(지금: ${values.has(key) ? '빈 값' : '없음'})`),
];
if (errors.length > 0) fail(errors);

console.log(
  `${ingress}: ALB 속성에 ${required.map(([key, expected]) => `${key}=${expected}`).join(', ')}와 값이 있는 ${requiredNonEmpty.join(', ')}가 있다`,
);
