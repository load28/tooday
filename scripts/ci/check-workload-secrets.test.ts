import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Fields } from './rendered-manifest.ts';

const script = join(import.meta.dir, 'check-workload-secrets.ts');
const workDir = mkdtempSync(join(tmpdir(), 'workload-secrets-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const workload = (apiVersion: string, kind: string, name: string, podSpec: Fields): Fields => ({
  apiVersion,
  kind,
  metadata: { name, namespace: 'tooday' },
  spec: { template: { spec: podSpec } },
});
const deployment = (name: string, podSpec: Fields) => workload('apps/v1', 'Deployment', name, podSpec);
const configRef = { configMapRef: { name: 'config' } };
const appSecret = { secretRef: { name: 'bff-secrets' } };
const ownerSecret = { secretRef: { name: 'bff-migrate-secrets' } };
const appUrl = {
  name: 'APP_DATABASE_URL',
  valueFrom: { secretKeyRef: { key: 'DATABASE_URL', name: 'bff-secrets' } },
};
const keyOf = (secret: string, key: string) => ({ name: 'X', valueFrom: { secretKeyRef: { name: secret, key } } });
const bffContainer = { name: 'bff', envFrom: [configRef, appSecret] };
const migrateContainer = { name: 'migrate', env: [appUrl], envFrom: [configRef, ownerSecret] };

const bff = (podSpec: Fields = {}) => deployment('bff', { containers: [bffContainer], ...podSpec });
const web = (podSpec: Fields = {}) => deployment('web', { containers: [{ name: 'web', envFrom: [configRef] }], ...podSpec });
const migrate = (container: Fields = migrateContainer) => workload('batch/v1', 'Job', 'bff-migrate', { containers: [container] });
const service: Fields = { apiVersion: 'v1', kind: 'Service', metadata: { name: 'bff', namespace: 'tooday' } };

const ownerCommand = (container: Fields = { ...migrateContainer, envFrom: [ownerSecret] }): Fields => ({
  ...workload('batch/v1', 'Job', '', { containers: [container] }),
  metadata: { generateName: 'bff-owner-command-', namespace: 'tooday' },
});

const passedRender =
  '<렌더>: 워크로드 3개(Deployment tooday/bff, Deployment tooday/web, Job tooday/bff-migrate)가 정해 둔 비밀만 받는다';
const passedOperations = '<운영>: 워크로드 1개(Job tooday/bff-owner-command-)가 정해 둔 비밀만 받는다';

const toYaml = (resources: readonly Fields[]): string => resources.map((item) => JSON.stringify(item)).join('\n---\n');

let caseCount = 0;
const run = (
  resources: readonly Fields[],
  operations: Readonly<Record<string, readonly Fields[]>> = { 'a.yaml': [ownerCommand()] },
) => {
  caseCount += 1;
  const file = join(workDir, `rendered-${caseCount}.yaml`);
  const directory = join(workDir, `operations-${caseCount}`);
  writeFileSync(file, toYaml(resources));
  for (const [name, items] of Object.entries(operations)) {
    mkdirSync(join(directory, dirname(name)), { recursive: true });
    writeFileSync(join(directory, name), toYaml(items));
  }
  const { exitCode, stdout } = Bun.spawnSync([process.execPath, script, file, directory]);
  const lines = stdout.toString().trimEnd().split('\n');
  return { exitCode, lines: lines.map((line) => line.replace(file, '<렌더>').replace(directory, '<운영>')) };
};

const wrongLine = (source: string, label: string) =>
  expect.stringContaining(`::error file=${source}::${label}: 비밀을 받는 자리가 정해 둔 것과 같아야 한다`);

const expectWrong = (resources: readonly Fields[], label: string) => {
  expect(run(resources)).toEqual({ exitCode: 1, lines: [wrongLine('<렌더>', label), passedOperations] });
};

test('정해 둔 비밀만 받으면 통과한다', () => {
  expect(run([service, bff(), web(), migrate()])).toEqual({ exitCode: 0, lines: [passedRender, passedOperations] });
});

describe('앱이 소유자의 비밀을 받으면 실패한다', () => {
  test.each<[string, Fields]>([
    ['같은 컨테이너', { containers: [{ ...bffContainer, envFrom: [configRef, appSecret, ownerSecret] }] }],
    ['두 번째 컨테이너', { containers: [bffContainer, { name: 'side', envFrom: [ownerSecret] }] }],
    ['initContainer', { initContainers: [{ name: 'init', envFrom: [ownerSecret] }] }],
    ['키 하나', { containers: [{ ...bffContainer, env: [keyOf('bff-migrate-secrets', 'DATABASE_URL')] }] }],
    ['볼륨', { volumes: [{ name: 'owner', secret: { secretName: 'bff-migrate-secrets' } }] }],
    ['projected 볼륨', { volumes: [{ name: 'owner', projected: { sources: [{ secret: { name: 'bff-migrate-secrets' } }] } }] }],
    ['앱의 비밀 대신', { containers: [{ ...bffContainer, envFrom: [configRef, ownerSecret] }] }],
  ])('%s', (_label, podSpec) => {
    expectWrong([bff(podSpec), web(), migrate()], 'Deployment tooday/bff');
  });
});

describe('Job이 앱의 비밀을 더 받으면 실패한다', () => {
  test.each<[string, Fields]>([
    ['비밀 전체', { ...migrateContainer, envFrom: [configRef, appSecret, ownerSecret] }],
    ['다른 키', { ...migrateContainer, env: [appUrl, keyOf('bff-secrets', 'BFF_JWT_SECRET')] }],
  ])('%s', (_label, container) => {
    expectWrong([bff(), web(), migrate(container)], 'Job tooday/bff-migrate');
  });
});

test('비밀을 받지 않던 워크로드나 새 워크로드가 비밀을 받으면 실패한다', () => {
  expectWrong([bff(), web({ imagePullSecrets: [{ name: 'registry' }] }), migrate()], 'Deployment tooday/web');
  expectWrong([bff(), web(), migrate(), deployment('admin', { containers: [{ name: 'admin' }] })], 'Deployment tooday/admin');
});

test('정해 둔 워크로드가 렌더에 없으면 실패한다', () => {
  expectWrong([bff(), web()], 'Job tooday/bff-migrate');
});

describe('overlay 밖에서 만드는 워크로드(deploy/k8s/operations)', () => {
  const deployed = [bff(), web(), migrate()];
  const label = 'Job tooday/bff-owner-command-';
  const appSecretToo = ownerCommand({ ...migrateContainer, envFrom: [ownerSecret, appSecret] });

  test.each<[string, Record<string, readonly Fields[]>, string]>([
    ['앱의 비밀 전체를 더 받는다', { 'a.yaml': [appSecretToo] }, label],
    ['같은 이름의 두 번째 Job이 더 받는다', { 'a.yaml': [appSecretToo], 'b.yaml': [ownerCommand()] }, label],
    ['하위 폴더의 새 워크로드가 받는다', { 'a.yaml': [ownerCommand()], 'debug/b.yaml': [migrate()] }, 'Job tooday/bff-migrate'],
    ['숨은 파일의 새 워크로드가 받는다', { 'a.yaml': [ownerCommand()], '.b.yaml': [migrate()] }, 'Job tooday/bff-migrate'],
    ['정해 둔 Job이 없다', { 'a.yaml': [service] }, label],
  ])('%s', (_label, operations, wrongLabel) => {
    const { exitCode, lines } = run(deployed, operations);
    expect(lines).toEqual([passedRender, wrongLine('<운영>', wrongLabel)]);
    expect(exitCode).toBe(1);
  });

  test('같은 Job을 overlay에 넣으면 실패한다', () => {
    expectWrong([...deployed, ownerCommand()], label);
  });

  test('폴더를 주지 않으면 실패한다', () => {
    const file = join(workDir, 'only-rendered.yaml');
    writeFileSync(file, toYaml(deployed));
    const { exitCode, stdout } = Bun.spawnSync([process.execPath, script, file]);
    expect(stdout.toString()).toContain('두 번째 인자로 준다');
    expect(exitCode).toBe(1);
  });
});

test('소유자의 비밀을 적은 매니페스트는 정해 둔 넷뿐이다', () => {
  const manifests = join(import.meta.dir, '../../deploy');
  const files = [...new Bun.Glob('**/*.{yaml,yml,json}').scanSync({ cwd: manifests })].sort();
  expect(files.filter((file) => readFileSync(join(manifests, file), 'utf8').includes('bff-migrate-secrets'))).toEqual([
    'k8s/base/bff-migrate-job.yaml',
    'k8s/operations/owner-command-job.yaml',
    'k8s/overlays/local/kustomization.yaml',
    'k8s/overlays/production/external-secret.yaml',
  ]);
});
