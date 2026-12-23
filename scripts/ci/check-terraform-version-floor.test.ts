import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-terraform-version-floor.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'version-floor-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

let fileCount = 0;
const runArgs = (args: readonly string[]) => {
  const result = Bun.spawnSync([process.execPath, script, ...args]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};
const runText = (content: string, ciVersion: string) => {
  fileCount += 1;
  const file = join(workDir, `config-${fileCount}.json`);
  writeFileSync(file, content);
  return runArgs([file, ciVersion]);
};
const runCore = (requiredCore: unknown, ciVersion: string) =>
  runText(JSON.stringify({ path: '.', required_core: requiredCore }), ciVersion);
const errorLines = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error::'));

describe('통과', () => {
  test('지금 main 설정: >= 1.14 + 1.14.9', () => {
    const { exitCode, stdout } = runCore(['>= 1.14'], '1.14.9');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('CI Terraform 1.14.9의 줄이 required_version ">= 1.14"의 하한 줄과 같다');
  });

  test.each([
    ['공백 없는 표기 + 패치 0', '>=1.14', '1.14.0'],
    ['major 경계', '>= 2.0', '2.0.3'],
    ['Go \\s 다섯 글자(공백·탭·줄바꿈·폼피드·캐리지 리턴)를 앞뒤·사이에', ' \t>=\n\f1.14 \r', '1.14.9'],
  ])('%s', (_, constraint, ciVersion) => {
    expect(runCore([constraint], ciVersion).exitCode).toBe(0);
  });
});

describe('거부: CI 줄과 하한 줄이 다름', () => {
  test.each([
    ['CI가 하한보다 앞선 minor(이 검사의 이유)', '1.15.0'],
    ['CI가 하한보다 뒤진 minor', '1.13.5'],
    ['major만 다름', '2.14.0'],
    ['minor가 문자열 앞부분만 같음', '1.140.0'],
  ])('%s', (_, ciVersion) => {
    const { exitCode, stdout } = runCore(['>= 1.14'], ciVersion);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining(`CI Terraform ${ciVersion}의 줄(`)]);
  });

  test('하한 major가 CI major의 앞부분만 같음', () => {
    expect(runCore(['>= 1.14'], '11.14.0').exitCode).toBe(1);
  });
});

describe('거부: 하한 형태', () => {
  test.each([
    ['~>', '~> 1.14'],
    ['=', '= 1.14.9'],
    ['연산자 없음', '1.14'],
    ['>', '> 1.13'],
    ['쉼표로 여러 제약', '>= 1.14, < 2.0'],
    ['쉼표로 여러 제약(하한이 뒤)', '< 2.0, >= 1.14'],
    ['패치까지 쓴 하한', '>= 1.14.0'],
    ['major만', '>= 1'],
    ['v 접두', '>= v1.14'],
    ['사전 출시', '>= 1.14-beta'],
    ['Go 정규식 \\s가 아닌 공백(NBSP)', '>=\u00a01.14'],
    ['Go 정규식 \\s가 아닌 공백(세로 탭)', '>=\u000b1.14'],
  ])('%s', (_, constraint) => {
    const { exitCode, stdout } = runCore([constraint], '1.14.9');
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('">= MAJOR.MINOR" 하나여야 한다')]);
  });
});

describe('거부: required_core', () => {
  test('키 없음(config-inspect는 비어 있으면 키를 빼고 쓴다)', () => {
    const { exitCode, stdout } = runText(JSON.stringify({ path: '.' }), '1.14.9');
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('required_core가 없다')]);
  });

  test.each([
    ['빈 배열', []],
    ['둘(맞는 하한이 앞)', ['>= 1.14', '>= 1.13']],
    ['둘(맞는 하한이 뒤)', ['>= 1.13', '>= 1.14']],
  ])('%s', (_, requiredCore) => {
    const { exitCode, stdout } = runCore(requiredCore, '1.14.9');
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('required_version이 정확히 하나여야 한다')]);
  });

  test.each([
    ['문자열', '>= 1.14'],
    ['문자열 아닌 항목', [1.14]],
    ['null', null],
  ])('배열이 아니거나 문자열 배열이 아님: %s', (_, requiredCore) => {
    const { exitCode, stdout } = runCore(requiredCore, '1.14.9');
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('required_core가 문자열 배열이 아니다')]);
  });

  test('깨진 JSON', () => {
    const { exitCode, stdout } = runText('{"required_core": [', '1.14.9');
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('JSON으로 읽을 수 없다')]);
  });
});

describe('거부: CI 버전 형태', () => {
  test.each([
    ['minor까지만', '1.14'],
    ['v 접두', 'v1.14.9'],
    ['사전 출시', '1.14.9-rc1'],
    ['빈 문자열', ''],
  ])('%s', (_, ciVersion) => {
    const { exitCode, stdout } = runCore(['>= 1.14'], ciVersion);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('MAJOR.MINOR.PATCH여야 한다')]);
  });
});

describe('거부: 인자', () => {
  test.each([
    ['없음', []],
    ['파일만', [join(workDir, 'unused.json')]],
  ])('%s', (_, args) => {
    const { exitCode, stdout } = runArgs(args);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('CI Terraform 버전을 인자로 준다')]);
  });
});

type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, unknown> };
type Job = { env?: Record<string, unknown>; defaults?: { run?: { 'working-directory'?: string } }; steps: Step[] };

describe('CI terraform job', () => {
  const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as {
    env?: Record<string, unknown>;
    jobs: { terraform: Job };
  };
  const job = workflow.jobs.terraform;
  const checkIndex = job.steps.findIndex(({ run }) => run?.includes('scripts/ci/check-terraform-version-floor.ts '));

  test('검사 단계는 하나이고 config-inspect 출력과 job의 $TERRAFORM_VERSION을 받는다', () => {
    const uses = job.steps.filter(({ run }) => run?.includes('scripts/ci/check-terraform-version-floor.ts '));
    expect(uses).toHaveLength(1);
    expect(job.defaults?.run?.['working-directory']).toBe('deploy/terraform');
    expect(uses[0]).not.toHaveProperty('working-directory');
    expect(uses[0]?.run?.trim().split('\n')).toEqual([
      'go run github.com/hashicorp/terraform-config-inspect@v0.0.0-20260904064934-75d64de68c31 --json . > "$RUNNER_TEMP/config-inspect.json"',
      'bun ../../scripts/ci/check-terraform-version-floor.ts "$RUNNER_TEMP/config-inspect.json" "$TERRAFORM_VERSION"',
    ]);
  });

  test('TERRAFORM_VERSION은 job env 한 곳에서만 정하고 받는 단계도 그 값을 쓴다', () => {
    expect(job.env?.TERRAFORM_VERSION).toEqual(expect.stringMatching(/^[0-9]+\.[0-9]+\.[0-9]+$/));
    expect(workflow.env ?? {}).not.toHaveProperty('TERRAFORM_VERSION');
    expect(job.steps.filter(({ env }) => env !== undefined && 'TERRAFORM_VERSION' in env)).toEqual([]);
    const download = job.steps.find(({ name }) => name === 'Download Terraform (pinned sha256)');
    expect(download?.run).toContain('releases.hashicorp.com/terraform/${TERRAFORM_VERSION}/');
  });

  test('검사 앞에서 Go를 정확한 버전으로 고정해 설치한다', () => {
    const setupGo = job.steps.findIndex(({ uses }) => uses?.startsWith('actions/setup-go@'));
    expect(setupGo).toBeGreaterThanOrEqual(0);
    expect(setupGo).toBeLessThan(checkIndex);
    expect(job.steps[setupGo]?.uses).toMatch(/^actions\/setup-go@[0-9a-f]{40}$/);
    expect(job.steps[setupGo]?.with?.['go-version']).toEqual(expect.stringMatching(/^[0-9]+\.[0-9]+\.[0-9]+$/));
  });
});
