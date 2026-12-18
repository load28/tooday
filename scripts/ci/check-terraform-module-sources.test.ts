import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = join(import.meta.dir, 'check-terraform-module-sources.ts');
const workDir = mkdtempSync(join(tmpdir(), 'module-sources-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

type Module = { key: string; source: string; version: string };

const actualTree: readonly Module[] = [
  { key: 'eks', source: 'registry.terraform.io/terraform-aws-modules/eks/aws', version: '21.30.2' },
  { key: 'eks.kms', source: 'registry.terraform.io/terraform-aws-modules/kms/aws', version: '4.0.0' },
  { key: 'eks.eks_managed_node_group', source: './modules/eks-managed-node-group', version: '' },
  { key: 'eks.eks_managed_node_group.user_data', source: '../_user_data', version: '' },
  {
    key: 'aws_lb_controller_identity',
    source: 'registry.terraform.io/terraform-aws-modules/eks-pod-identity/aws',
    version: '2.12.0',
  },
  {
    key: 'external_secrets_identity',
    source: 'registry.terraform.io/terraform-aws-modules/eks-pod-identity/aws',
    version: '2.12.0',
  },
  { key: 'vpc', source: 'registry.terraform.io/terraform-aws-modules/vpc/aws', version: '6.9.0' },
];

let fileCount = 0;
const run = (content: string) => {
  fileCount += 1;
  const file = join(workDir, `modules-${fileCount}.json`);
  writeFileSync(file, content);
  const result = Bun.spawnSync([process.execPath, script, file]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};
const runModules = (modules: readonly unknown[], formatVersion: unknown = '1.0') =>
  run(JSON.stringify({ format_version: formatVersion, modules }));
const withOne = (module: Module) => runModules([...actualTree, module]);
const errorLines = (stdout: string) => stdout.split('\n').filter((line) => line.startsWith('::error::'));

describe('통과', () => {
  test('실제 트리 모양(레지스트리 + 중첩 레지스트리 + 중첩 로컬)', () => {
    const { exitCode, stdout } = runModules(actualTree);
    expect(exitCode).toBe(0);
    expect(stdout).toContain('7개 모듈(중첩 포함)의 출처가 모두 공개 레지스트리 또는 로컬 경로다');
  });

  test.each([
    ['호스트를 생략한 레지스트리 주소', 'terraform-aws-modules/iam/aws'],
    ['레지스트리 //subdir', 'registry.terraform.io/terraform-aws-modules/iam/aws//modules/iam-role'],
    ['호스트 생략 + //subdir', 'terraform-aws-modules/iam/aws//modules/iam-role'],
    ['NAME 64자', `terraform-aws-modules/${'a'.repeat(64)}/aws`],
    ['가운데 _가 있는 이름', 'terraform_aws_modules/iam_role/aws'],
    ['PROVIDER 64자', `terraform-aws-modules/iam/${'a'.repeat(64)}`],
  ])('%s', (_, source) => {
    expect(withOne({ key: 'extra', source, version: '5.47.1' }).exitCode).toBe(0);
  });

  test('format_version 주 번호 1의 다음 부 번호', () => {
    expect(runModules(actualTree, '1.1').exitCode).toBe(0);
  });
});

describe('거부: 출처', () => {
  test.each([
    ['HTTP 아카이브', 'https://example.com/vpc.zip', ''],
    ['S3', 's3::https://s3.amazonaws.com/b/vpc.zip', ''],
    ['GCS', 'gcs::https://www.googleapis.com/storage/v1/b/vpc.zip', ''],
    ['git(전체 semver ref)', 'git::https://github.com/o/r.git?ref=v1.2.3', ''],
    ['hg', 'hg::https://example.com/r?ref=v1.2.3', ''],
    ['다른 레지스트리', 'app.terraform.io/o/n/aws', '1.0.0'],
    ['호스트 앞부분만 같은 것', 'registry.terraform.io.example.com/o/n/aws', '1.0.0'],
    ['세 부분이 아닌 주소', 'o/n', '1.0.0'],
    ['다섯 부분 주소(호스트 + 네 부분)', 'registry.terraform.io/x/o/n/aws', '1.0.0'],
    ['다섯 부분 주소(호스트 없음)', 'x/o/n/aws/y', '1.0.0'],
    ['PROVIDER 대문자', 'o/n/AWS', '1.0.0'],
    ['NAMESPACE가 하이픈으로 시작', '-o/n/aws', '1.0.0'],
    ['절대 경로', '/abs/path', ''],
    ['file URL', 'file:///x', ''],
    ['점으로 시작하지만 로컬 경로가 아님', '.terraform/modules/x', ''],
    ['점 세 개', '.../x', ''],
    ['빈 출처', '', ''],
    ['스킴 있는 URL(// 없음)', 'https:o/n/aws', ''],
    ['NAME에 점', 'o/n.x/aws', '1.0.0'],
    ['NAME이 하이픈으로 끝남', 'o/n-/aws', '1.0.0'],
    ['PROVIDER 뒤에 점', 'o/n/aws.x', '1.0.0'],
    ['NAME 65자', `o/${'a'.repeat(65)}/aws`, '1.0.0'],
    ['PROVIDER 65자', `o/n/${'a'.repeat(65)}`, '1.0.0'],
  ])('%s', (_, source, version) => {
    const { exitCode, stdout } = withOne({ key: 'extra', source, version });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([
      `::error::모듈 extra(source "${source}"): 공개 레지스트리(registry.terraform.io)도 로컬 경로(./, ../)도 아닌 출처다`,
    ]);
  });

  test('레지스트리 주소인데 설치된 버전이 비어 있다', () => {
    const { exitCode, stdout } = withOne({ key: 'extra', source: 'terraform-aws-modules/iam/aws', version: '' });
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([
      '::error::모듈 extra(source "terraform-aws-modules/iam/aws"): 공개 레지스트리 주소인데 설치된 버전이 비어 있다',
    ]);
  });

  test('좋은 항목 사이의 중첩 항목 하나 — 메시지에 키가 나온다', () => {
    const bad = { key: 'eks.kms', source: 'https://example.com/kms.zip', version: '' };
    const { exitCode, stdout } = runModules([...actualTree.slice(0, 1), bad, ...actualTree.slice(2)]);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout)).toEqual([
      '::error::모듈 eks.kms(source "https://example.com/kms.zip"): 공개 레지스트리(registry.terraform.io)도 로컬 경로(./, ../)도 아닌 출처다',
    ]);
  });

  test('나쁜 항목 여럿을 모두 보고한다', () => {
    const { exitCode, stdout } = runModules([
      { key: 'a', source: 'https://example.com/a.zip', version: '' },
      ...actualTree,
      { key: 'b', source: 'git::https://example.com/b.git?ref=v1.0.0', version: '' },
    ]);
    expect(exitCode).toBe(1);
    expect(errorLines(stdout).map((line) => line.split('(')[0])).toEqual(['::error::모듈 a', '::error::모듈 b']);
  });
});

describe('거부: 입력 형식', () => {
  test.each([
    ['모듈 0개', JSON.stringify({ format_version: '1.0', modules: [] }), 'modules가 비어 있다'],
    [
      'format_version 2.0',
      JSON.stringify({ format_version: '2.0', modules: actualTree }),
      'format_version의 주 번호가 1이어야 한다',
    ],
    [
      'format_version 10.0',
      JSON.stringify({ format_version: '10.0', modules: actualTree }),
      'format_version의 주 번호가 1이어야 한다',
    ],
    ['format_version 없음', JSON.stringify({ modules: actualTree }), 'format_version의 주 번호가 1이어야 한다'],
    [
      'format_version 숫자',
      JSON.stringify({ format_version: 1, modules: actualTree }),
      'format_version의 주 번호가 1이어야 한다',
    ],
    ['modules가 배열 아님', JSON.stringify({ format_version: '1.0', modules: {} }), 'modules가 배열이 아니다'],
    ['modules 없음', JSON.stringify({ format_version: '1.0' }), 'modules가 배열이 아니다'],
    [
      'source가 문자열 아님',
      JSON.stringify({ format_version: '1.0', modules: [...actualTree, { key: 'x', source: null, version: '' }] }),
      'key·source·version이 문자열이 아닌 항목이 있다',
    ],
    [
      'key 없음',
      JSON.stringify({ format_version: '1.0', modules: [...actualTree, { source: './x', version: '' }] }),
      'key·source·version이 문자열이 아닌 항목이 있다',
    ],
    ['깨진 JSON', '{"format_version": "1.0", "modules": [', 'JSON으로 읽을 수 없다'],
    ['JSON null', 'null', 'format_version의 주 번호가 1이어야 한다'],
  ])('%s', (_, content, message) => {
    const { exitCode, stdout } = run(content);
    expect(exitCode).toBe(1);
    const lines = errorLines(stdout);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(message);
  });

  test('파일 경로 인자 없음', () => {
    const result = Bun.spawnSync([process.execPath, script]);
    expect(result.exitCode).toBe(1);
    expect(errorLines(result.stdout.toString())).toEqual(['::error::terraform modules -json 출력 파일 경로를 인자로 준다']);
  });
});
