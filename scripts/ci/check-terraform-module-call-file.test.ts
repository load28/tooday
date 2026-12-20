import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-terraform-module-call-file.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'module-call-file-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

let fileCount = 0;
const runArgs = (args: readonly string[]) => {
  const result = Bun.spawnSync([process.execPath, script, ...args]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};
const runText = (content: string) => {
  fileCount += 1;
  const file = join(workDir, `config-${fileCount}.json`);
  writeFileSync(file, content);
  return runArgs([file]);
};
const runCalls = (moduleCalls: unknown) => runText(JSON.stringify({ path: '.', module_calls: moduleCalls }));
const errorLines = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error::'));

const call = (name: string, filename: unknown, line = 1) => ({
  name,
  source: `terraform-aws-modules/${name}/aws`,
  version: '1.0.0',
  pos: { filename, line },
});
const mainCalls = {
  aws_lb_controller_identity: call('aws_lb_controller_identity', 'main.tf', 76),
  eks: call('eks', 'main.tf', 37),
  external_secrets_identity: call('external_secrets_identity', 'main.tf', 92),
  vpc: call('vpc', 'main.tf', 11),
};

describe('통과', () => {
  test('지금 main 모양: 호출 넷이 모두 main.tf', () => {
    const { exitCode, stdout } = runCalls(mainCalls);
    expect(exitCode).toBe(0);
    expect(stdout).toContain('중첩 모듈 호출 4개가 모두 main.tf에 있다');
  });

  test('config-inspect 인자 경로가 붙은 filename', () => {
    expect(runCalls({ vpc: call('vpc', 'deploy/terraform/main.tf') }).exitCode).toBe(0);
  });

  test('호출 없음', () => {
    const { exitCode, stdout } = runCalls({});
    expect(exitCode).toBe(0);
    expect(stdout).toContain('중첩 모듈 호출 0개가 모두 main.tf에 있다');
  });
});

describe('거부: main.tf가 아닌 파일', () => {
  test.each([
    ['다른 파일', 'eks.tf'],
    ['main.tf로 끝나는 다른 이름', 'xmain.tf'],
    ['JSON 문법 파일', 'main.tf.json'],
    ['override 파일(main_override.tf)', 'main_override.tf'],
    ['override 파일(override.tf)', 'override.tf'],
    ['main.tf 디렉터리 아래 파일', 'main.tf/eks.tf'],
    ['대소문자가 다른 이름', 'Main.tf'],
    ['앞에 공백이 있는 이름', ' main.tf'],
  ])('%s', (_, filename) => {
    const { exitCode, stdout } = runCalls({ ...mainCalls, eks: call('eks', filename, 7) });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([
      expect.stringContaining(`module "eks"이 ${filename}:7에 있다 — 표준 모듈 구조는 중첩 모듈 호출을 main.tf에 둔다`),
    ]);
  });

  test('나쁜 호출 둘이면 오류 줄 둘', () => {
    const { exitCode, stdout } = runCalls({ ...mainCalls, eks: call('eks', 'eks.tf'), vpc: call('vpc', 'network.tf') });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([
      expect.stringContaining('module "eks"이 eks.tf:1에 있다'),
      expect.stringContaining('module "vpc"이 network.tf:1에 있다'),
    ]);
  });
});

describe('거부: 호출 항목 형태', () => {
  test.each([
    ['항목 null', null, '호출이 객체가 아니다'],
    ['항목 문자열', 'main.tf', '호출이 객체가 아니다'],
    ['pos 없음', { name: 'eks' }, 'pos가 객체가 아니다'],
    ['filename 없음', { name: 'eks', pos: { line: 1 } }, 'pos.filename이 문자열이 아니다'],
    ['filename 숫자', { name: 'eks', pos: { filename: 1, line: 1 } }, 'pos.filename이 문자열이 아니다'],
  ])('%s', (_, value, message) => {
    const { exitCode, stdout } = runCalls({ ...mainCalls, eks: value });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining(`module "eks": ${message}`)]);
  });
});

describe('거부: module_calls', () => {
  test('키 없음(config-inspect는 omitempty 없이 늘 쓴다)', () => {
    const { exitCode, stdout } = runText(JSON.stringify({ path: '.' }));
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('module_calls가 없다')]);
  });

  test.each([
    ['null', null],
    ['배열', [call('eks', 'main.tf')]],
  ])('객체가 아님: %s', (_, moduleCalls) => {
    const { exitCode, stdout } = runCalls(moduleCalls);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('module_calls가 객체가 아니다')]);
  });

  test('깨진 JSON', () => {
    const { exitCode, stdout } = runText('{"module_calls": {');
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('JSON으로 읽을 수 없다')]);
  });

  test.each([
    ['배열', [{ module_calls: mainCalls }]],
    ['null', null],
  ])('최상위가 객체가 아님: %s', (_, top) => {
    const { exitCode, stdout } = runText(JSON.stringify(top));
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('최상위가 객체가 아니다')]);
  });

  test('인자 없음', () => {
    const { exitCode, stdout } = runArgs([]);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('출력 파일 경로를 인자로 준다')]);
  });
});

type Step = { name?: string; run?: string; 'working-directory'?: string };
type Job = { defaults?: { run?: { 'working-directory'?: string } }; steps: Step[] };

describe('CI terraform job', () => {
  const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as {
    jobs: { terraform: Job };
  };
  const { steps } = workflow.jobs.terraform;
  const runLines = (step: Step | undefined) => step?.run?.trim().split('\n') ?? [];
  const checkCommand = 'bun ../../scripts/ci/check-terraform-module-call-file.ts ';
  const checkIndex = steps.findIndex((step) => runLines(step).some((line) => line.startsWith(checkCommand)));
  const floorIndex = steps.findIndex(({ run }) => run?.includes('scripts/ci/check-terraform-version-floor.ts '));
  const testIndex = steps.findIndex(({ run }) => run === 'bun test ./scripts/ci/check-terraform-module-call-file.test.ts');

  test('검사 단계는 하나이고 job 기본 작업 디렉터리에서 돈다', () => {
    expect(steps.filter(({ run }) => run?.includes('check-terraform-module-call-file.ts'))).toHaveLength(1);
    expect(workflow.jobs.terraform.defaults?.run?.['working-directory']).toBe('deploy/terraform');
    expect(steps[checkIndex]).not.toHaveProperty('working-directory');
    expect(runLines(steps[checkIndex])).toHaveLength(1);
  });

  test('검사 인자는 Version floor 단계가 config-inspect 출력을 쓰는 파일이고 그 단계 뒤에 있다', () => {
    const written = runLines(steps[floorIndex])
      .map((line) => / > ("[^"]+")$/.exec(line)?.[1])
      .filter((file) => file !== undefined);
    expect(written).toHaveLength(1);
    expect(runLines(steps[checkIndex])).toEqual([`${checkCommand}${written[0]}`]);
    expect(floorIndex).toBeGreaterThanOrEqual(0);
    expect(checkIndex).toBeGreaterThan(floorIndex);
  });

  test('테스트 단계는 검사 앞에서 저장소 루트로 돈다', () => {
    expect(testIndex).toBeGreaterThanOrEqual(0);
    expect(testIndex).toBeLessThan(checkIndex);
    expect(steps[testIndex]?.['working-directory']).toBe('.');
  });
});
