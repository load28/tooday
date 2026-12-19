import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-alb-request-validation.ts');
const workDir = mkdtempSync(join(tmpdir(), 'alb-request-validation-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const annotation = 'alb.ingress.kubernetes.io/load-balancer-attributes';
const namespace = 'tooday';
const valid =
  'idle_timeout.timeout_seconds=60,routing.http.drop_invalid_header_fields.enabled=true,' +
  'routing.http.desync_mitigation_mode=strictest,access_logs.s3.enabled=true,access_logs.s3.bucket=tooday-alb-logs';

type Manifest = { metadata: { name: string; namespace?: string; annotations: Record<string, unknown> } };

const productionIngress = (): Manifest => {
  const source = Bun.YAML.parse(
    readFileSync(join(import.meta.dir, '../../deploy/k8s/overlays/production/ingress.yaml'), 'utf8'),
  ) as Manifest;
  return { ...source, metadata: { ...source.metadata, namespace } };
};

const ingress = (name: string, attributes: string | undefined) => ({
  apiVersion: 'networking.k8s.io/v1',
  kind: 'Ingress',
  metadata: {
    name,
    namespace,
    annotations: {
      'alb.ingress.kubernetes.io/scheme': 'internet-facing',
      ...(attributes === undefined ? {} : { [annotation]: attributes }),
    },
  },
  spec: { ingressClassName: 'alb' },
});

const service = { apiVersion: 'v1', kind: 'Service', metadata: { name: 'bff', namespace } };
const deployment = { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'bff', namespace } };

let fileCount = 0;
const runText = (content: string) => {
  fileCount += 1;
  const file = join(workDir, `rendered-${fileCount}.yaml`);
  writeFileSync(file, content);
  const result = Bun.spawnSync([process.execPath, script, file]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};
const run = (...resources: unknown[]) => runText(resources.map((resource) => JSON.stringify(resource)).join('\n---\n'));
const errorsOf = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error file='));
const runAttributes = (attributes: string | undefined) => run(service, ingress('tooday', attributes), deployment);

describe('통과', () => {
  test('지금 렌더 결과 모양: production ingress.yaml의 Ingress 하나와 다른 리소스들', () => {
    const { exitCode, stdout } = run(service, productionIngress(), deployment);
    expect(exitCode).toBe(0);
    expect(stdout).toContain('Ingress tooday/tooday의 ALB 속성에');
  });

  test('Ingress 둘이 모두 필수 값을 가진다', () => {
    const { exitCode, stdout } = run(ingress('first', valid), service, ingress('second', valid));
    expect(exitCode).toBe(0);
    expect(stdout).toContain('Ingress tooday/first, tooday/second의 ALB 속성에');
  });

  test('이스케이프한 쉼표로 끝나면 컨트롤러는 쉼표를 bucket 값으로 받는다', () => {
    const { exitCode } = runAttributes(`${valid}\\,`);
    expect(exitCode).toBe(0);
  });
});

describe('거부 — 속성 값', () => {
  test.each([
    ['routing.http.desync_mitigation_mode', 'strictest', 'defensive'],
    ['routing.http.drop_invalid_header_fields.enabled', 'true', 'false'],
    ['access_logs.s3.enabled', 'true', 'false'],
  ])('%s 값이 다르거나 없다', (key, expected, other) => {
    const changed = runAttributes(valid.replace(`${key}=${expected}`, `${key}=${other}`));
    expect(changed.exitCode).toBe(1);
    expect(errorsOf(changed.stdout)).toEqual([
      `::error file=${workDir}/rendered-${fileCount}.yaml::Ingress tooday/tooday: ${annotation}에 ${key}=${expected}가 있어야 한다(지금: ${other})`,
    ]);

    const removed = runAttributes(valid.replace(`,${key}=${expected}`, ''));
    expect(removed.exitCode).toBe(1);
    expect(errorsOf(removed.stdout)[0]).toContain(`${key}=${expected}가 있어야 한다(지금: 없음)`);
  });

  test.each([
    ['없음', valid.replace(',access_logs.s3.bucket=tooday-alb-logs', '')],
    ['빈 값', valid.replace('access_logs.s3.bucket=tooday-alb-logs', 'access_logs.s3.bucket=')],
    ['빈 값', valid.replace('access_logs.s3.bucket=tooday-alb-logs', 'access_logs.s3.bucket=\\ ')],
  ])('access_logs.s3.bucket %s', (state, attributes) => {
    const { exitCode, stdout } = runAttributes(attributes);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)[0]).toContain(`access_logs.s3.bucket가 비어 있지 않은 값으로 있어야 한다(지금: ${state})`);
  });

  test('주석이 없다', () => {
    const { exitCode, stdout } = runAttributes(undefined);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toHaveLength(4);
  });

  test('키=값 형식이 아닌 항목', () => {
    const { exitCode, stdout } = runAttributes(`${valid},idle_timeout`);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)[0]).toContain('키=값 형식이 아닌 항목 "idle_timeout"가 있다');
  });

  test('bucket 값 끝 쉼표 — 필수 값 검사로는 잡히지 않는 자리', () => {
    const { exitCode, stdout } = runAttributes(`${valid},`);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toHaveLength(1);
    expect(errorsOf(stdout)[0]).toContain('값이 쉼표로 끝난다');
  });

  test('같은 키가 두 번 — 뒤 값이 필수 값이어도 거부한다', () => {
    const { exitCode, stdout } = runAttributes(`routing.http.desync_mitigation_mode=monitor,${valid}`);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toHaveLength(1);
    expect(errorsOf(stdout)[0]).toContain('routing.http.desync_mitigation_mode가 두 번 이상 있다');
  });

  test('이스케이프한 쉼표로 다른 값 안에 필수 쌍을 숨긴다', () => {
    const { exitCode, stdout } = runAttributes(
      'idle_timeout.timeout_seconds=60\\,routing.http.desync_mitigation_mode=strictest,routing.http.drop_invalid_header_fields.enabled=true,' +
        'access_logs.s3.enabled=true,access_logs.s3.bucket=tooday-alb-logs',
    );
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)[0]).toContain('routing.http.desync_mitigation_mode=strictest가 있어야 한다(지금: 없음)');
  });
});

describe('거부 — 리소스', () => {
  test('Ingress가 없다', () => {
    const { exitCode, stdout } = run(service, deployment);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)[0]).toContain('렌더 결과에 Ingress가 없다');
  });

  test.each([
    ['앞', [ingress('bad', valid.replace('=strictest', '=monitor')), ingress('good', valid)]],
    ['뒤', [ingress('good', valid), ingress('bad', valid.replace('=strictest', '=monitor'))]],
  ])('Ingress 둘 중 %s 것만 나쁘다', (_, ingresses) => {
    const { exitCode, stdout } = run(service, ...ingresses);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toHaveLength(1);
    expect(errorsOf(stdout)[0]).toContain('Ingress tooday/bad: ');
  });

  test.each([
    ['IngressClassParams', { apiVersion: 'elbv2.k8s.aws/v1beta1', kind: 'IngressClassParams', metadata: { name: 'alb' } }],
    ['IngressClass', { apiVersion: 'networking.k8s.io/v1', kind: 'IngressClass', metadata: { name: 'alb' } }],
  ])('렌더 결과에 %s가 있다', (kind, resource) => {
    const { exitCode, stdout } = run(service, ingress('tooday', valid), resource);
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)).toHaveLength(1);
    expect(errorsOf(stdout)[0]).toContain(`렌더 결과에 ${kind} alb가 있다`);
  });

  test('깨진 YAML', () => {
    const { exitCode, stdout } = runText('kind: Ingress\n  bad: [\n');
    expect(exitCode).toBe(1);
    expect(errorsOf(stdout)[0]).toContain('YAML로 읽을 수 없다');
  });

  test('인자 없음', () => {
    const result = Bun.spawnSync([process.execPath, script]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toContain('::error::렌더한 매니페스트');
  });
});
