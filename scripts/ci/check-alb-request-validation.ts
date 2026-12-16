import { readFileSync } from 'node:fs';

const annotation = 'alb.ingress.kubernetes.io/load-balancer-attributes';
const required: ReadonlyArray<readonly [string, string]> = [
  ['routing.http.desync_mitigation_mode', 'strictest'],
  ['routing.http.drop_invalid_header_fields.enabled', 'true'],
];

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
const value = manifest?.metadata?.annotations?.[annotation];
const attributes = (typeof value === 'string' ? value.split(',') : []).map((pair) => {
  const [key = '', ...rest] = pair.split('=');
  return [key.trim(), rest.join('=').trim()] as const;
});

const keys = attributes.map(([key]) => key);
const duplicates = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
const values = new Map(attributes);
const errors = [
  ...duplicates.map((key) => `${annotation}에 ${key}가 두 번 이상 있다 — ALB에 어느 값이 적용될지 소스로 알 수 없다`),
  ...required
    .filter(([key, expected]) => values.get(key) !== expected)
    .map(([key, expected]) => `${annotation}에 ${key}=${expected}가 있어야 한다(지금: ${values.get(key) ?? '없음'})`),
];
if (errors.length > 0) fail(errors);

console.log(`${ingress}: ALB 속성에 ${required.map(([key, expected]) => `${key}=${expected}`).join(', ')}가 있다`);
