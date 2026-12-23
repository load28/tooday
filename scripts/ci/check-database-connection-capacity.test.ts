import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-database-connection-capacity.ts');
const workDir = mkdtempSync(join(tmpdir(), 'database-connection-capacity-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

let fileCount = 0;
const run = (content: unknown) => {
  fileCount += 1;
  const file = join(workDir, `config-${fileCount}.json`);
  writeFileSync(file, JSON.stringify(content));
  const result = Bun.spawnSync([process.execPath, script, file]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString().replaceAll(file, 'FILE').trim() };
};
const instanceClass = (value: unknown) => ({
  variables: { db_instance_class: { name: 'db_instance_class', type: 'string', default: value } },
});

const needed = '앱 계정 2 × 한도 150 + Job 1 + 운영 여유 10 = 311';

test.each([
  ['db.t4g.medium', `${needed}, db.t4g.medium의 max_connections 400 × 0.8 = 320`],
  ['db.t4g.large', `${needed}, db.t4g.large의 max_connections 823 × 0.8 = 658`],
])('%s는 두 계정이 한도를 채워도 자리가 남는다', (value, stdout) => {
  expect(run(instanceClass(value))).toEqual({ exitCode: 0, stdout });
});

test('작은 인스턴스로 바꾸면 실패한다', () => {
  expect(run(instanceClass('db.t4g.small'))).toEqual({
    exitCode: 1,
    stdout:
      '::error::FILE: 두 앱 계정이 한도를 채우면 소유자의 자리가 모자란다: ' +
      `${needed}, db.t4g.small의 max_connections 189 × 0.8 = 151`,
  });
});

test('표에 없는 인스턴스면 실패한다', () => {
  const { exitCode, stdout } = run(instanceClass('db.m7g.large'));
  expect(exitCode).toBe(1);
  expect(stdout).toStartWith('::error::FILE: db.m7g.large의 max_connections를 모른다.');
});

test.each([
  ['기본값이 없다', instanceClass(undefined)],
  ['기본값이 숫자다', instanceClass(4)],
  ['변수가 없다', { variables: {} }],
  ['variables가 없다', {}],
])('값을 읽을 수 없으면 실패한다: %s', (_label, content) => {
  expect(run(content)).toEqual({
    exitCode: 1,
    stdout: '::error::FILE: variable "db_instance_class"의 기본값이 문자열이 아니다',
  });
});

describe('CI 연결', () => {
  test('terraform job이 config-inspect 출력을 만든 뒤 검사한다', () => {
    const workflow = Bun.YAML.parse(readFileSync(join(import.meta.dir, '../../.github/workflows/test.yml'), 'utf8')) as {
      jobs: { terraform: { steps: { run?: string }[] } };
    };
    const runs = workflow.jobs.terraform.steps.map(({ run: command }) => command?.trim() ?? '');
    const inspect = runs.findIndex((command) => command.includes('--json . > "$RUNNER_TEMP/config-inspect.json"'));
    const check = runs.indexOf('bun ../../scripts/ci/check-database-connection-capacity.ts "$RUNNER_TEMP/config-inspect.json"');
    expect(inspect).toBeGreaterThanOrEqual(0);
    expect(check).toBeGreaterThan(inspect);
  });
});
