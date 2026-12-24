import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-app-connection-limit.ts');
const workDir = mkdtempSync(join(tmpdir(), 'app-connection-limit-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const deployment = (maxSurge: unknown = 1) => ({
  kind: 'Deployment',
  metadata: { name: 'bff' },
  spec: { strategy: { rollingUpdate: { maxSurge } } },
});
const autoscaler = (maxReplicas: unknown = 10) => ({
  kind: 'HorizontalPodAutoscaler',
  metadata: { name: 'bff' },
  spec: { maxReplicas },
});
const config = (poolSize: unknown = '10') => ({
  kind: 'ConfigMap',
  metadata: { name: 'bff-config-b9hbmt7f5b' },
  data: { BFF_PG_POOL_SIZE: poolSize },
});
const web = { kind: 'HorizontalPodAutoscaler', metadata: { name: 'web' }, spec: { maxReplicas: 100 } };

let fileCount = 0;
const run = (...resources: unknown[]) => {
  fileCount += 1;
  const file = join(workDir, `rendered-${fileCount}.yaml`);
  writeFileSync(file, resources.map((resource) => JSON.stringify(resource)).join('\n---\n'));
  const result = Bun.spawnSync([process.execPath, script, file]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString().replaceAll(file, 'FILE').trim() };
};

describe('앱 계정의 연결 한도', () => {
  test.each([
    ['지금 값', [10, 1, '10'], 121],
    ['한도와 같은 값', [14, 1, '9'], 150],
  ] as const)('%s이면 통과한다', (_label, [replicas, surge, pool], needed) => {
    expect(run(deployment(surge), autoscaler(replicas), config(pool), web)).toEqual({
      exitCode: 0,
      stdout:
        `FILE: (maxReplicas ${replicas} + maxSurge ${surge}) × (BFF_PG_POOL_SIZE ${pool} + 준비 점검 1) = ${needed}, ` +
        '앱 계정의 연결 한도 150 안이다',
    });
  });

  test.each([
    ['Pod 최대 수', [13, 1, '10'], 154],
    ['한꺼번에 더 뜨는 Pod', [10, 4, '10'], 154],
    ['풀 크기', [10, 1, '13'], 154],
  ] as const)('%s를 올려 한도를 넘기면 실패한다', (_label, [replicas, surge, pool], needed) => {
    const { exitCode, stdout } = run(deployment(surge), autoscaler(replicas), config(pool));
    expect(exitCode).toBe(1);
    expect(stdout).toStartWith('::error file=FILE::앱이 쓸 연결이 계정의 연결 한도(150)를 넘는다');
    expect(stdout).toEndWith(`= ${needed}`);
  });

  test.each([
    ['HPA가 없다', [deployment(), config()], 'HorizontalPodAutoscaler bff가 정확히 하나여야 한다(0개)'],
    ['Deployment가 없다', [autoscaler(), config()], 'Deployment bff가 정확히 하나여야 한다(0개)'],
    ['풀 크기가 없다', [deployment(), autoscaler()], 'BFF_PG_POOL_SIZE를 가진 ConfigMap가 정확히 하나여야 한다(0개)'],
    [
      '풀 크기가 두 곳에 있다',
      [deployment(), autoscaler(), config(), config('20')],
      'BFF_PG_POOL_SIZE를 가진 ConfigMap가 정확히 하나여야 한다(2개)',
    ],
    ['maxSurge가 비율이다', [deployment('25%'), autoscaler(), config()], 'maxSurge가 1 이상의 정수가 아니다: "25%"'],
    ['풀 크기가 비었다', [deployment(), autoscaler(), config('')], 'BFF_PG_POOL_SIZE가 1 이상의 정수가 아니다: ""'],
  ])('값을 정할 수 없으면 실패한다: %s', (_label, resources, message) => {
    expect(run(...resources)).toEqual({ exitCode: 1, stdout: `::error file=FILE::${message}` });
  });
});
