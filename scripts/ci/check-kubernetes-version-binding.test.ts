import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const script = join(import.meta.dir, 'check-kubernetes-version-binding.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'kubernetes-version-binding-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const { kubernetesVersion: pinnedVersion, tag } = kubernetesOpenApi;
const nextMinor = pinnedVersion.replace(/\d+$/, (minor) => String(Number(minor) + 1));

let fileCount = 0;
const runArgs = (args: readonly string[]) => {
  const result = Bun.spawnSync([process.execPath, script, ...args]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};
const runText = (content: string) => {
  fileCount += 1;
  const file = join(workDir, `config-${fileCount}.json`);
  writeFileSync(file, content);
  return { ...runArgs([file]), file };
};
const runVariables = (variables: unknown) => runText(JSON.stringify({ path: '.', variables, module_calls: {} }));
const errorLines = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error::'));

const kubernetesVersion = (rest: Record<string, unknown>) => ({
  name: 'kubernetes_version',
  type: 'string',
  required: false,
  pos: { filename: 'variables.tf', line: 19 },
  ...rest,
});
const mainVariables = {
  cluster_name: { name: 'cluster_name', type: 'string', default: 'tooday', required: false },
  kubernetes_version: kubernetesVersion({ default: pinnedVersion }),
};
const bindingReason =
  `렌더한 파드 템플릿의 키를 검사하는 스키마(scripts/ci/pinned-kubernetes-openapi.ts, kubernetes ${tag} api/openapi-spec/v3/api__v1_openapi.json)가 이 버전의 것이다. ` +
  '버전을 바꾸면 그 파일의 tag·sha256도 그 버전의 원문으로 함께 바꾼다';

describe('통과', () => {
  test(`지금 main 모양: 기본값 "${pinnedVersion}"`, () => {
    const { exitCode, stdout } = runVariables(mainVariables);
    expect(exitCode).toBe(0);
    expect(stdout).toBe(
      `variable "kubernetes_version"의 기본값 "${pinnedVersion}"이 파드 템플릿 키 스키마의 쿠버네티스 버전과 같다(kubernetes ${tag} api/openapi-spec/v3/api__v1_openapi.json)\n`,
    );
  });
});

describe('거부: 기본값이 표의 버전과 정확히 같지 않다', () => {
  test.each([
    ['패치까지 쓴 값', `${pinnedVersion}.0`],
    ['앞 공백', ` ${pinnedVersion}`],
    ['끝 공백', `${pinnedVersion} `],
    ['빈 문자열', ''],
    ['v 접두', `v${pinnedVersion}`],
    ['다음 마이너', nextMinor],
    ['숫자', Number(pinnedVersion)],
    ['null(기본값 없음)', null],
  ])('%s', (_, value) => {
    const { exitCode, stdout, file } = runVariables({
      ...mainVariables,
      kubernetes_version: kubernetesVersion({ default: value }),
    });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([
      `::error::${file}: variable "kubernetes_version"의 기본값이 정확히 "${pinnedVersion}"이어야 한다(지금: ${JSON.stringify(value)}) — ${bindingReason}`,
    ]);
  });

  test('default 키 없음', () => {
    const { exitCode, stdout, file } = runVariables({ ...mainVariables, kubernetes_version: kubernetesVersion({}) });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([
      `::error::${file}: variable "kubernetes_version"의 기본값이 정확히 "${pinnedVersion}"이어야 한다(지금: 없음) — ${bindingReason}`,
    ]);
  });
});

describe('거부: 입력 형태', () => {
  test('변수 없음', () => {
    const { exitCode, stdout } = runVariables({ cluster_name: mainVariables.cluster_name });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('variable "kubernetes_version"이 없다')]);
  });

  test.each([
    ['null', null],
    ['문자열', '1.33'],
  ])('변수 항목이 %s', (_, value) => {
    const { exitCode, stdout } = runVariables({ ...mainVariables, kubernetes_version: value });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('variable "kubernetes_version"이 객체가 아니다')]);
  });

  test('variables 키 없음', () => {
    const { exitCode, stdout } = runText(JSON.stringify({ path: '.' }));
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('variables가 없다')]);
  });

  test.each([
    ['null', null],
    ['배열', [mainVariables.kubernetes_version]],
  ])('variables가 %s', (_, variables) => {
    const { exitCode, stdout } = runVariables(variables);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('variables가 객체가 아니다')]);
  });

  test.each([
    ['배열', '[]'],
    ['문자열', '"variables"'],
  ])('최상위가 %s', (_, text) => {
    const { exitCode, stdout } = runText(text);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('최상위가 객체가 아니다')]);
  });

  test('깨진 JSON', () => {
    const { exitCode, stdout } = runText('{"variables": {');
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([expect.stringContaining('JSON으로 읽을 수 없다')]);
  });

  test('인자가 없다', () => {
    const { exitCode, stdout } = runArgs([]);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual(['::error::terraform-config-inspect --json 출력 파일 경로를 인자로 준다']);
  });
});

describe('CI 연결', () => {
  test('terraform job은 config-inspect 출력 뒤에 이 검사의 테스트 단계를 검사 단계 앞에 둔다', () => {
    const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as {
      jobs: { terraform: { steps: { run?: string; 'working-directory'?: string }[] } };
    };
    const steps = workflow.jobs.terraform.steps;
    const runs = steps.map(({ run }) => run?.trim() ?? '');
    const inspectStep = runs.findIndex((run) => run.includes('--json . > "$RUNNER_TEMP/config-inspect.json"'));
    const testStep = runs.indexOf('bun test ./scripts/ci/check-kubernetes-version-binding.test.ts');
    const checkStep = runs.indexOf('bun ../../scripts/ci/check-kubernetes-version-binding.ts "$RUNNER_TEMP/config-inspect.json"');
    expect(inspectStep).toBeGreaterThanOrEqual(0);
    expect(testStep).toBeGreaterThan(inspectStep);
    expect(checkStep).toBeGreaterThan(testStep);
    expect(steps[testStep]?.['working-directory']).toBe('.');
  });
});
