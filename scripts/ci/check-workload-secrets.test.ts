import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
const bffContainer = { name: 'bff', envFrom: [configRef, appSecret] };
const migrateContainer = { name: 'migrate', env: [appUrl], envFrom: [configRef, ownerSecret] };

const bff = (podSpec: Fields = {}) => deployment('bff', { containers: [bffContainer], ...podSpec });
const web = (podSpec: Fields = {}) => deployment('web', { containers: [{ name: 'web', envFrom: [configRef] }], ...podSpec });
const migrate = (container: Fields = migrateContainer) => workload('batch/v1', 'Job', 'bff-migrate', { containers: [container] });
const service: Fields = { apiVersion: 'v1', kind: 'Service', metadata: { name: 'bff', namespace: 'tooday' } };

let caseCount = 0;
const run = (resources: readonly Fields[]) => {
  caseCount += 1;
  const file = join(workDir, `rendered-${caseCount}.yaml`);
  writeFileSync(file, resources.map((item) => JSON.stringify(item)).join('\n---\n'));
  const { exitCode, stdout } = Bun.spawnSync([process.execPath, script, file]);
  const lines = stdout.toString().trimEnd().split('\n');
  return { exitCode, lines: lines.map((line) => line.replace(file, '<파일>')) };
};

const expectWrong = (resources: readonly Fields[], label: string) => {
  const { exitCode, lines } = run(resources);
  expect(lines).toEqual([expect.stringContaining(`::error file=<파일>::${label}: 비밀을 받는 자리가 정해 둔 것과 같아야 한다`)]);
  expect(exitCode).toBe(1);
};

test('정해 둔 비밀만 받으면 통과한다', () => {
  expect(run([service, bff(), web(), migrate()])).toEqual({
    exitCode: 0,
    lines: ['<파일>: 워크로드 3개(Deployment tooday/bff, Deployment tooday/web, Job tooday/bff-migrate)가 정해 둔 비밀만 받는다'],
  });
});

describe('앱이 소유자의 비밀을 받으면 실패한다', () => {
  test.each<[string, Fields]>([
    ['같은 컨테이너', { containers: [{ ...bffContainer, envFrom: [configRef, appSecret, ownerSecret] }] }],
    ['두 번째 컨테이너', { containers: [bffContainer, { name: 'side', envFrom: [ownerSecret] }] }],
    ['initContainer', { initContainers: [{ name: 'init', envFrom: [ownerSecret] }] }],
    [
      '키 하나',
      {
        containers: [
          { ...bffContainer, env: [{ name: 'X', valueFrom: { secretKeyRef: { name: 'bff-migrate-secrets', key: 'DATABASE_URL' } } }] },
        ],
      },
    ],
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
    [
      '다른 키',
      {
        ...migrateContainer,
        env: [appUrl, { name: 'X', valueFrom: { secretKeyRef: { name: 'bff-secrets', key: 'BFF_JWT_SECRET' } } }],
      },
    ],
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
