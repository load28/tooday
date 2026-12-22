import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Fields, readResources } from './ci/rendered-manifest.ts';

const repo = join(import.meta.dir, '..');
type Pod = Fields & { readonly containers: readonly [Fields] };
type Job = Fields & { readonly spec: Fields & { readonly template: Fields & { readonly spec: Pod } } };
const readJob = (file: string): Job => {
  const jobs = readResources(join(repo, 'deploy/k8s', file)) as Job[];
  expect(jobs).toHaveLength(1);
  return jobs[0] as Job;
};
const template = readJob('operations/owner-command-job.yaml');
const migrate = readJob('base/bff-migrate-job.yaml');

describe('Job 틀', () => {
  test('마이그레이션 Job과 같은 제한으로 돌고 두 비밀만 받는다. 설정 묶음은 받지 않는다', () => {
    const [migrateContainer] = migrate.spec.template.spec.containers;
    const container = {
      ...migrateContainer,
      name: 'owner-command',
      command: ['bun', 'src/owner-command.ts'],
      envFrom: [{ secretRef: { name: 'bff-migrate-secrets' } }],
    };
    expect<Fields>(template.spec.template.spec).toEqual({ ...migrate.spec.template.spec, containers: [container] });
    expect(existsSync(join(repo, 'apps/bff/src/owner-command.ts'))).toBe(true);
  });

  test('이름을 새로 받고, 실패해도 다시 돌지 않고, 한 시간 뒤 지워진다', () => {
    const labels = { 'app.kubernetes.io/name': 'bff-owner-command' };
    expect<Fields>(template).toEqual({
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: { generateName: 'bff-owner-command-', namespace: 'tooday', labels },
      spec: {
        backoffLimit: 0,
        activeDeadlineSeconds: 300,
        ttlSecondsAfterFinished: 3600,
        template: { metadata: { labels }, spec: template.spec.template.spec },
      },
    });
  });
});

describe('실행', () => {
  const work = mkdtempSync(join(tmpdir(), 'owner-command-'));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const calls = join(work, 'calls');
  const job = join(work, 'job.json');
  const image = '111122223333.dkr.ecr.ap-northeast-2.amazonaws.com/tooday-bff:0123abc';
  const name = 'job.batch/bff-owner-command-x1';
  writeFileSync(
    join(work, 'kubectl'),
    `#!/usr/bin/env bash
echo "$*" >>"${calls}"
[ "$3" = "$FAIL" ] && { echo "$3 거절" >&2; exit 1; }
case "$3" in
  get) echo "${image}" ;;
  create) cat >"${job}"; echo ${name} ;;
  wait) printf %s "$OUTCOME" ;;
  logs) echo '{"message":"audit_event"}' ;;
esac
`,
  );
  chmodSync(join(work, 'kubectl'), 0o755);
  beforeEach(() => {
    writeFileSync(calls, '');
    rmSync(job, { force: true });
  });
  const run = (args: readonly string[], { FAIL = '', OUTCOME = 'SuccessCriteriaMet' } = {}) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, join(import.meta.dir, 'owner-command.ts'), ...args], {
      env: { PATH: `${work}:${process.env.PATH}`, FAIL, OUTCOME },
      stderr: 'pipe',
    });
    return {
      exitCode,
      stdout: stdout.toString(),
      stderr: stderr.toString(),
      calls: readFileSync(calls, 'utf8').trim().split('\n'),
    };
  };
  const getCall =
    '--namespace tooday get deployment bff --output jsonpath={.spec.template.spec.containers[?(@.name=="bff")].image}';
  const createCall = '--namespace tooday create --output name --filename -';
  const waitCall =
    `--namespace tooday wait ${name} --for=jsonpath={.status.conditions[0].status}=True --timeout=6m ` +
    '--output=jsonpath={.status.conditions[0].type}';
  const logsCall = `--namespace tooday logs ${name}`;

  test('지금 배포된 이미지와 받은 인자로 Job을 만들고, 끝나면 로그를 보여 준다', () => {
    const args = ['audit-events', `a "b" 'c' $d`];
    expect(run(args)).toEqual({
      exitCode: 0,
      stdout: '{"message":"audit_event"}\n',
      stderr: `${name}\n`,
      calls: [getCall, createCall, waitCall, logsCall],
    });
    const created = JSON.parse(readFileSync(job, 'utf8')) as Job;
    const [container] = template.spec.template.spec.containers;
    const pod = { ...template.spec.template.spec, containers: [{ ...container, image, args }] };
    expect<Fields>(created).toEqual({
      ...template,
      spec: { ...template.spec, template: { ...template.spec.template, spec: pod } },
    });
  });

  test.each(['FailureTarget', 'Failed', ''])('Job이 실패하면(%j) 로그를 보여 주고 1로 끝난다', (OUTCOME) => {
    expect(run(['drop-app-login', 'tooday_app_1'], { OUTCOME })).toMatchObject({
      exitCode: 1,
      stdout: '{"message":"audit_event"}\n',
    });
  });

  test.each([
    ['get', '', [getCall]],
    ['create', '', [getCall, createCall]],
    ['wait', `${name}\n`, [getCall, createCall, waitCall]],
    ['logs', `${name}\n`, [getCall, createCall, waitCall, logsCall]],
  ])('kubectl %s이 실패하면 만든 Job의 이름과 그 오류를 보여 주고 1로 끝난다', (FAIL, shownName, expected) => {
    expect(run(['drop-app-login', 'tooday_app_1'], { FAIL })).toEqual({
      exitCode: 1,
      stdout: '',
      stderr: `${shownName}${FAIL} 거절\n`,
      calls: expected,
    });
  });
});
