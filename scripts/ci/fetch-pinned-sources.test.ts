import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scheduleUrl } from './argocd-support.ts';
import { versionsUrl } from './eks-version-support.ts';
import { openApiUrl } from './kubernetes-openapi.ts';
import { argoCdReleaseSchedule } from './pinned-argocd-release-schedule.ts';
import { eksKubernetesVersions } from './pinned-eks-kubernetes-versions.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const workDir = mkdtempSync(join(tmpdir(), 'fetch-pinned-sources-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const content = '고정한 원문이 아닌 내용';
const actual = createHash('sha256').update(content).digest('hex');
const preload = join(workDir, 'other-content.ts');
writeFileSync(preload, `globalThis.fetch = async () => new Response(${JSON.stringify(content)});\n`);

const run = (script: string, args: readonly string[]) => {
  const result = Bun.spawnSync([process.execPath, '--preload', preload, join(import.meta.dir, script), ...args], { env: {} });
  return { exitCode: result.exitCode, lines: result.stdout.toString().trimEnd().split('\n') };
};

const sources = [
  {
    script: 'fetch-kubernetes-openapi.ts',
    url: openApiUrl(kubernetesOpenApi),
    sha256: kubernetesOpenApi.sha256,
    usage: '받은 쿠버네티스 OpenAPI 문서를 저장할 파일 경로를 인자로 준다',
  },
  {
    script: 'fetch-eks-kubernetes-versions.ts',
    url: versionsUrl(eksKubernetesVersions),
    sha256: eksKubernetesVersions.sha256,
    usage: '받은 Amazon EKS 쿠버네티스 버전 문서를 저장할 파일 경로를 인자로 준다',
  },
  {
    script: 'fetch-argocd-release-schedule.ts',
    url: scheduleUrl(argoCdReleaseSchedule),
    sha256: argoCdReleaseSchedule.sha256,
    usage: '받은 Argo CD 릴리스 일정 문서를 저장할 파일 경로를 인자로 준다',
  },
];

describe.each(sources)('$script', ({ script, url, sha256, usage }) => {
  test('저장할 경로가 없으면 오류', () => {
    expect(run(script, [])).toEqual({ exitCode: 1, lines: [`::error::${usage}`] });
  });

  test('받은 내용이 고정한 sha256과 다르면 고정한 주소와 값을 보이고 파일을 남기지 않는다', () => {
    const output = join(workDir, script);
    expect(run(script, [output])).toEqual({
      exitCode: 1,
      lines: [`::error::${url}: sha256이 정확히 ${sha256}이어야 한다(지금: ${actual}) — 고정한 원문과 다른 파일은 쓰지 않는다`],
    });
    expect(existsSync(output)).toBe(false);
  });
});

test('CI 연결: checks job이 원문을 처음 받기 전에 받기 테스트를 돌린다', () => {
  const workflow = Bun.YAML.parse(readFileSync(join(import.meta.dir, '../../.github/workflows/test.yml'), 'utf8')) as {
    jobs: { checks: { steps: { readonly run?: string }[] } };
  };
  const runs = workflow.jobs.checks.steps.map(({ run: command }) => command?.trim() ?? '');
  const testStep = runs.indexOf('bun test ./scripts/ci/pinned-download.test.ts ./scripts/ci/fetch-pinned-sources.test.ts');
  expect(testStep).toBeGreaterThanOrEqual(0);
  expect(runs.findIndex((command) => command.startsWith('bun scripts/ci/fetch-'))).toBeGreaterThan(testStep);
});
