import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argoCdReleaseFiles } from './pinned-argocd-release-files.ts';

const script = join(import.meta.dir, 'fetch-argocd-release-files.ts');
const workDir = mkdtempSync(join(tmpdir(), 'argocd-release-files-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const fileOf = (name: string, content: string): string => {
  const file = join(workDir, name);
  writeFileSync(file, content);
  return file;
};

const toolVersions = join(workDir, 'tool-versions.sh');
const testedVersions = join(workDir, 'tested-kubernetes-versions.md');

type RunOptions = { readonly env?: Record<string, string>; readonly bunArgs?: readonly string[] };

const run = (args: readonly string[], { env = {}, bunArgs = [] }: RunOptions = {}) => {
  const result = Bun.spawnSync([process.execPath, ...bunArgs, script, ...args], { env });
  return { exitCode: result.exitCode, lines: result.stdout.toString().trimEnd().split('\n') };
};

test.each([[[]], [['values.yaml']], [['values.yaml', toolVersions]]])('인자 %j가 모자라면 오류', (args) => {
  expect(run(args)).toEqual({
    exitCode: 1,
    lines: [
      '::error::Argo CD values 파일 경로, 받은 도구 버전 파일을 저장할 경로, 받은 Tested versions 문서를 저장할 경로를 인자로 준다',
    ],
  });
});

test('values 파일의 태그가 틀리면 받지 않고 그 파일을 붙여 오류', () => {
  const values = fileOf('bad-values.yaml', 'global:\n  image:\n    tag: latest\n');
  expect(run([values, toolVersions, testedVersions])).toEqual({
    exitCode: 1,
    lines: [
      `::error::${values}: global.image.tag가 v<주>.<부>.<패치>@sha256:<64자> 꼴의 정확한 Argo CD 릴리스 태그와 다이제스트여야 한다(지금: "latest")`,
    ],
  });
});

describe('원문을 쓸 수 없을 때', () => {
  const values = fileOf('values.yaml', `global:\n  image:\n    tag: v3.5.13@sha256:${'a'.repeat(64)}\n`);
  const urlOf = (path: string) => `https://raw.githubusercontent.com/argoproj/argo-cd/v3.5.13/${path}`;
  const hint = `${values}의 태그를 바꿨으면 새 태그의 원문을 읽고 scripts/ci/pinned-argocd-release-files.ts의 값을 그 원문에 맞춘다`;

  test('받지 못하면 values 파일의 태그로 만든 두 주소의 오류를 모두 보이고 파일을 남기지 않는다', () => {
    const env = { HTTPS_PROXY: 'http://127.0.0.1:1', https_proxy: 'http://127.0.0.1:1' };
    const preload = fileOf('no-wait.ts', 'Bun.sleep = async () => {};\n');
    const { exitCode, lines } = run([values, toolVersions, testedVersions], { env, bunArgs: ['--preload', preload] });
    expect(exitCode).toBe(1);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toStartWith(`::error::${urlOf('hack/tool-versions.sh')}: 받을 수 없다: `);
    expect(lines[1]).toStartWith(`::error::${urlOf('docs/operator-manual/tested-kubernetes-versions.md')}: 받을 수 없다: `);
    for (const line of lines) expect(line).toEndWith(`. ${hint}`);
    expect([existsSync(toolVersions), existsSync(testedVersions)]).toEqual([false, false]);
  });

  test('받은 내용이 고정한 sha256과 다르면 두 파일의 오류를 모두 보이고 파일을 남기지 않는다', () => {
    const content = 'KUSTOMIZE_VERSION=5.8.3\n';
    const actual = createHash('sha256').update(content).digest('hex');
    const preload = fileOf('other-content.ts', `globalThis.fetch = async () => new Response(${JSON.stringify(content)});\n`);
    const errorOf = (path: string, sha256: string) =>
      `::error::${urlOf(path)}: sha256이 정확히 ${sha256}이어야 한다(지금: ${actual}) — 고정한 원문과 다른 파일은 쓰지 않는다. ${hint}`;
    expect(run([values, toolVersions, testedVersions], { bunArgs: ['--preload', preload] })).toEqual({
      exitCode: 1,
      lines: [
        errorOf('hack/tool-versions.sh', argoCdReleaseFiles.toolVersions.sha256),
        errorOf('docs/operator-manual/tested-kubernetes-versions.md', argoCdReleaseFiles.testedKubernetesVersions.sha256),
      ],
    });
    expect([existsSync(toolVersions), existsSync(testedVersions)]).toEqual([false, false]);
  });
});
