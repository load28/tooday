import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const unavailableOnce = join(workDir, 'unavailable-once.ts');
writeFileSync(
  unavailableOnce,
  `const answers = [new Response("", { status: 503 }), new Response(${JSON.stringify(content)})];
Bun.sleep = async () => {}; globalThis.fetch = async () => answers.shift();\n`,
);

const run = (script: string, args: readonly string[], preloaded = preload) => {
  const result = Bun.spawnSync([process.execPath, '--preload', preloaded, join(import.meta.dir, script), ...args], { env: {} });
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

describe('fetch-pinned-file.ts', () => {
  const url = 'https://example.com/tool.tar.gz';
  const usage = '::error::받을 주소, 고정한 sha256, 저장할 파일 경로를 차례로 인자로 준다';

  test.each([[[]], [[url]], [[url, actual]]])('인자 %j가 모자라면 오류', (args) => {
    expect(run('fetch-pinned-file.ts', args)).toEqual({ exitCode: 1, lines: [usage] });
  });

  test('sha256이 같으면 그대로 저장하고, 다르면 저장하지 않고 실패한다', () => {
    const output = join(workDir, 'tool.tar.gz');
    const wrong = '0'.repeat(64);
    expect(run('fetch-pinned-file.ts', [url, wrong, output])).toEqual({
      exitCode: 1,
      lines: [`::error::${url}: sha256이 정확히 ${wrong}이어야 한다(지금: ${actual}) — 고정한 원문과 다른 파일은 쓰지 않는다`],
    });
    expect(existsSync(output)).toBe(false);
    expect(run('fetch-pinned-file.ts', [url, actual, output]).exitCode).toBe(0);
    expect(readFileSync(output, 'utf8')).toBe(content);
  });

  test('첫 요청이 503이면 다시 받아 저장한다', () => {
    const output = join(workDir, 'retried.tar.gz');
    expect(run('fetch-pinned-file.ts', [url, actual, output], unavailableOnce).exitCode).toBe(0);
    expect(readFileSync(output, 'utf8')).toBe(content);
  });
});

test('CI 연결: 워크플로의 단계는 바깥 파일을 스스로 받지 않고, 다시 받을 줄 아는 스크립트로 받는다', () => {
  const directory = join(import.meta.dir, '../../.github/workflows');
  const direct = readdirSync(directory).flatMap((file) => {
    const { jobs } = Bun.YAML.parse(readFileSync(join(directory, file), 'utf8')) as {
      jobs: Record<string, { steps: { readonly run?: string }[] }>;
    };
    return Object.values(jobs)
      .flatMap(({ steps }) => steps.flatMap(({ run: command = '' }) => command.replaceAll('\\\n', ' ').split('\n')))
      .filter((line) => /\b(?:curl|wget)\b|\btflint\b.*--init\b/.test(line))
      .map((line) => `${file}: ${line.trim()}`);
  });
  expect(direct, '`bun scripts/ci/fetch-pinned-file.ts <주소> <sha256> <저장할 경로>`로 받는다').toEqual([]);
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
