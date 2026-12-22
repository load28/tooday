import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Fields, readResources } from './ci/rendered-manifest.ts';

const repo = join(import.meta.dir, '..');
const [template = {}] = readResources(join(repo, 'deploy/k8s/operations/owner-command-job.yaml'));
const [migrate = {}] = readResources(join(repo, 'deploy/k8s/base/bff-migrate-job.yaml'));

type Job = { spec: { template: { spec: Fields & { containers: Fields[] } } } & Fields };
const podOf = (job: Fields) => (job as Job).spec.template.spec;

describe('Job 틀', () => {
  test('마이그레이션 Job과 같은 제한으로 돌고, 두 비밀만 받는다', () => {
    const { containers, ...pod } = podOf(template);
    const { containers: migrateContainers, ...migratePod } = podOf(migrate);
    const [{ envFrom: _, name: __, command: ___, ...migrateContainer } = {} as Fields] = migrateContainers;
    expect(pod).toEqual(migratePod);
    expect(containers).toEqual([
      {
        ...migrateContainer,
        name: 'owner-command',
        command: ['bun', 'src/owner-command.ts'],
        envFrom: [{ secretRef: { name: 'bff-migrate-secrets' } }],
      },
    ]);
    expect(existsSync(join(repo, 'apps/bff/src/owner-command.ts'))).toBe(true);
  });

  test('이름을 새로 받고, 실패해도 다시 돌지 않고, 한 시간 뒤 지워진다', () => {
    const { template: _, ...spec } = (template as Job).spec;
    expect<Fields>({ ...template, spec }).toEqual({
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: {
        generateName: 'bff-owner-command-',
        namespace: 'tooday',
        labels: { 'app.kubernetes.io/name': 'bff-owner-command' },
      },
      spec: { backoffLimit: 0, activeDeadlineSeconds: 300, ttlSecondsAfterFinished: 3600 },
    });
  });
});

describe('실행', () => {
  const work = mkdtempSync(join(tmpdir(), 'owner-command-'));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const calls = join(work, 'calls');
  const job = join(work, 'job.json');
  const image = '111122223333.dkr.ecr.ap-northeast-2.amazonaws.com/tooday-bff:0123abc';
  writeFileSync(
    join(work, 'kubectl'),
    `#!/usr/bin/env bash
echo "$*" >>"${calls}"
case "$FAIL" in "$3") exit 1 ;; esac
case "$3" in
  get) echo "${image}" ;;
  create) cat >"${job}"; echo job.batch/bff-owner-command-x1 ;;
  logs) echo '{"message":"audit_event"}' ;;
esac
`,
  );
  chmodSync(join(work, 'kubectl'), 0o755);
  beforeEach(() => {
    writeFileSync(calls, '');
    rmSync(job, { force: true });
  });
  const run = (args: readonly string[], FAIL = '') => {
    const { exitCode, stdout } = Bun.spawnSync([process.execPath, join(import.meta.dir, 'owner-command.ts'), ...args], {
      env: { PATH: `${work}:${process.env.PATH}`, FAIL },
    });
    const verbs = readFileSync(calls, 'utf8')
      .trim()
      .split('\n')
      .map((call) => call.split(' ')[2]);
    return { exitCode, stdout: stdout.toString(), verbs };
  };

  test('지금 배포된 이미지와 받은 인자로 Job을 만들고, 로그를 보여 준 뒤 끝난 결과로 끝난다', () => {
    const args = ['audit-events', `a "b" 'c' $d`];
    expect(run(args)).toEqual({ exitCode: 0, stdout: '{"message":"audit_event"}\n', verbs: ['get', 'create', 'logs', 'wait'] });
    const created = JSON.parse(readFileSync(job, 'utf8')) as Fields;
    const [container = {}] = podOf(created).containers;
    expect(container).toEqual({ ...podOf(template).containers[0], image, args });
  });

  test.each([
    ['get', ['get']],
    ['create', ['get', 'create']],
    ['logs', ['get', 'create', 'logs', 'wait']],
    ['wait', ['get', 'create', 'logs', 'wait']],
  ])('kubectl %s이 실패하면 1로 끝난다', (verb, verbs) => {
    expect(run(['drop-app-login', 'tooday_app_1'], verb)).toMatchObject({ exitCode: 1, verbs });
  });
});
