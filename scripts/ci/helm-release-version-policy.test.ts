import { afterAll, describe, expect, test } from 'bun:test';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const terraformRoot = join(import.meta.dir, '../../deploy/terraform');
const workDir = mkdtempSync(join(tmpdir(), 'helm-release-version-policy-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const policyRule = 'opa_deny_helm_release_chart_version';
const fixtureFile = 'policy_fixture.tf';

type TflintIssue = {
  readonly rule: { readonly name: string };
  readonly message: string;
  readonly range: { readonly filename: string; readonly start: { readonly line: number } };
};
type TflintOutput = { readonly issues: readonly TflintIssue[]; readonly errors: readonly unknown[] };

let caseCount = 0;
const lintWithFixture = (fixture: string) => {
  caseCount += 1;
  const dir = join(workDir, `case-${caseCount}`);
  cpSync(terraformRoot, dir, {
    recursive: true,
    filter: (source) => source !== join(terraformRoot, '.terraform'),
  });
  writeFileSync(join(dir, fixtureFile), fixture);
  const result = Bun.spawnSync(['tflint', '--format=json', `--only=${policyRule}`], { cwd: dir });
  const output = JSON.parse(result.stdout.toString()) as TflintOutput;
  return {
    exitCode: result.exitCode,
    errors: output.errors,
    issues: output.issues.map((issue) => ({
      rule: issue.rule.name,
      file: issue.range.filename,
      line: issue.range.start.line,
      message: issue.message,
    })),
  };
};

const missing = 'helm_release에 version이 없다';
const unknown = 'helm_release의 version을 정적으로 알 수 없어';

describe('실제 설정과 TFLint 러너', () => {
  test('지금 설정에는 이슈가 없다', () => {
    const { exitCode, errors, issues } = lintWithFixture('');
    expect(errors).toEqual([]);
    expect(issues).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test.each([
    [
      'count = 0이라 만들지 않는 릴리스도 version을 검사한다',
      `resource "helm_release" "never_created" {
  count = 0
  name  = "x"
  chart = "x"
}
`,
      [[1, missing]],
    ],
    [
      'count를 정적으로 알 수 없는 릴리스도 version을 검사한다',
      `variable "release_count" {
  type        = number
  description = "x"
}

resource "helm_release" "unknown_count" {
  count = var.release_count
  name  = "x"
  chart = "x"
}
`,
      [[6, missing]],
    ],
    [
      'for_each의 each.value 버전은 정적으로 알 수 없다',
      `variable "releases" {
  type        = map(string)
  description = "x"
}

resource "helm_release" "per_item" {
  for_each = var.releases
  name     = each.key
  chart    = "x"
  version  = each.value
}
`,
      [[10, unknown]],
    ],
    [
      '모듈 출력 버전은 정적으로 알 수 없다',
      `resource "helm_release" "from_module_output" {
  name    = "x"
  chart   = "x"
  version = module.eks.cluster_version
}
`,
      [[4, unknown]],
    ],
    [
      'count = 0이어도 정확한 버전이면 통과한다',
      `resource "helm_release" "never_created_exact" {
  count   = 0
  name    = "x"
  chart   = "x"
  version = "1.2.3"
}
`,
      [],
    ],
  ] as const)('%s', (_name, fixture, expected) => {
    const { exitCode, errors, issues } = lintWithFixture(fixture);
    expect(errors).toEqual([]);
    expect(issues.map(({ rule, file, line }) => ({ rule, file, line }))).toEqual(
      expected.map(([line]) => ({ rule: policyRule, file: fixtureFile, line })),
    );
    issues.forEach((issue, index) => {
      expect(issue.message).toStartWith(expected[index]?.[1] ?? '');
    });
    expect(exitCode).toBe(expected.length === 0 ? 0 : 2);
  });
});
