import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archiveFile, type HelmChart, helmCharts } from './helm-charts.ts';

const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'helm-charts-'));
const archives = join(workDir, 'archives');
const terraform = join(workDir, 'terraform');
beforeEach(() => {
  rmSync(archives, { recursive: true, force: true });
  mkdirSync(archives);
  cpSync(join(repo, 'deploy/terraform'), terraform, { recursive: true });
});
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const run = (script: string, args: readonly string[], bunArgs: readonly string[] = []) => {
  const result = Bun.spawnSync([process.execPath, ...bunArgs, join(import.meta.dir, script), ...args], { env: {} });
  return { exitCode: result.exitCode, lines: result.stdout.toString().trimEnd().split('\n') };
};

describe('fetch-helm-charts.ts', () => {
  test('저장할 폴더가 없으면 오류', () => {
    expect(run('fetch-helm-charts.ts', [])).toEqual({
      exitCode: 1,
      lines: ['::error::받은 Helm 차트 묶음을 저장할 폴더 경로를 인자로 준다'],
    });
  });

  test('받은 묶음이 고정한 sha256과 다르면 두 주소의 오류를 모두 보이고 파일을 남기지 않는다', () => {
    const content = '고정한 차트가 아닌 내용';
    const preload = join(workDir, 'other-content.ts');
    writeFileSync(preload, `globalThis.fetch = async () => new Response(${JSON.stringify(content)});\n`);
    const actual = createHash('sha256').update(content).digest('hex');
    expect(run('fetch-helm-charts.ts', [archives], ['--preload', preload])).toEqual({
      exitCode: 1,
      lines: helmCharts.map(
        ({ archiveUrl, pin }) =>
          `::error::${archiveUrl}: sha256이 정확히 ${pin.sha256}이어야 한다(지금: ${actual}) — 고정한 원문과 다른 파일은 쓰지 않는다`,
      ),
    });
    expect(readdirSync(archives)).toEqual([]);
  });
});

describe('check-helm-charts.ts', () => {
  const tags = { argocd: 'v3.6.7', metrics_server: 'v0.9.2' };
  const values = {
    argocd: (tag: string) => `global:\n  image:\n    tag: ${tag}\n`,
    metrics_server: (tag: string) => `image:\n  tag: ${tag}\n`,
  };
  const write = async (chart: HelmChart, appVersion: string, tag: string) => {
    const { chart: name, version } = chart.pin;
    const metadata = JSON.stringify({ name, version, appVersion });
    await Bun.Archive.write(join(archives, archiveFile(chart)), { [`${name}/Chart.yaml`]: metadata }, { compress: 'gzip' });
    writeFileSync(join(terraform, chart.valuesFile), values[chart.release](`${tag}@sha256:${'a'.repeat(64)}`));
  };
  const check = async (appVersions: Record<HelmChart['release'], string>) => {
    for (const chart of helmCharts) await write(chart, appVersions[chart.release], tags[chart.release]);
    return run('check-helm-charts.ts', [archives, terraform]);
  };
  const lines = (appVersions: Record<HelmChart['release'], string>, prefix: string, reason: string) =>
    helmCharts.map(
      ({ release, pin }) =>
        `${prefix}차트 ${pin.chart} ${pin.version}의 appVersion ${appVersions[release]}, 덮은 이미지 태그 ${tags[release]}: ${reason}`,
    );

  test.each([[[]], [['archives']]])('인자 %j가 모자라면 오류', (args) => {
    expect(run('check-helm-charts.ts', args)).toEqual({
      exitCode: 1,
      lines: ['::error::받은 Helm 차트 묶음 폴더 경로와 values 파일이 있는 Terraform 폴더 경로를 인자로 준다'],
    });
  });

  test('두 차트 모두 appVersion과 덮은 태그가 맞으면 통과한다', async () => {
    const appVersions = { argocd: 'v3.6.6', metrics_server: '0.9.0' };
    expect(await check(appVersions)).toEqual({
      exitCode: 0,
      lines: lines(appVersions, '', '같은 마이너이고 태그의 패치가 appVersion보다 낮지 않다'),
    });
  });

  test('두 차트의 오류를 모두 보인다', async () => {
    const appVersions = { argocd: 'v3.7.0', metrics_server: '0.10.0' };
    expect(await check(appVersions)).toEqual({
      exitCode: 1,
      lines: lines(appVersions, '::error::', '마이너가 같아야 한다 — 차트 템플릿은 appVersion 마이너의 매니페스트를 따른다'),
    });
  });

  test.each(['argocd', 'metrics_server'] as const)('%s 묶음에서만 Chart.yaml을 읽지 못해도 실패한다', async (release) => {
    await check({ argocd: 'v3.6.6', metrics_server: '0.9.0' });
    const archive = join(archives, archiveFile({ release }));
    await Bun.Archive.write(archive, { 'other/Chart.yaml': 'name: other\n' }, { compress: 'gzip' });
    const { exitCode, lines: errors } = run('check-helm-charts.ts', [archives, terraform]);
    expect(exitCode).toBe(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toStartWith(`::error::${archive}: 차트 묶음에 객체 문서 하나로 된 `);
  });

  test.each([
    { argocd: 'v3.6.8', metrics_server: '0.9.0' },
    { argocd: 'v3.6.6', metrics_server: '0.9.3' },
  ])('한 차트만 틀려도 실패한다: %j', async (appVersions) => {
    const result = await check(appVersions);
    expect(result.exitCode).toBe(1);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toContain('태그의 패치가 appVersion보다 낮다');
  });

  test('values 파일의 태그를 읽지 못하면 그 파일을 붙여 오류', async () => {
    await check({ argocd: 'v3.6.6', metrics_server: '0.9.0' });
    for (const { release, valuesFile } of helmCharts) writeFileSync(join(terraform, valuesFile), values[release]('latest'));
    const { exitCode, lines: errors } = run('check-helm-charts.ts', [archives, terraform]);
    expect(exitCode).toBe(1);
    expect(errors).toEqual([
      `::error::${join(terraform, 'argocd-values.yaml')}: global.image.tag가 v<주>.<부>.<패치>@sha256:<64자> 꼴의 정확한 Argo CD 릴리스 태그와 다이제스트여야 한다(지금: "latest")`,
      `::error::${join(terraform, 'metrics-server-values.yaml')}: image.tag가 v<주>.<부>.<패치>@sha256:<64자> 꼴의 정확한 metrics-server 릴리스 태그와 다이제스트여야 한다(지금: "latest")`,
    ]);
  });
});

describe('CI 연결', () => {
  const { checks, terraform: terraformJob } = (
    Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as {
      jobs: { checks: { steps: { readonly run?: string }[] }; terraform: { steps: unknown[] } };
    }
  ).jobs;

  test('checks job이 테스트, 받기, 검사를 차례로 돌린다', () => {
    const runs = checks.steps.map(({ run: command }) => command?.trim() ?? '');
    const testStep = runs.indexOf('bun test ./scripts/ci/helm-charts.test.ts ./scripts/ci/check-helm-charts.test.ts');
    const fetchStep = runs.indexOf(
      'mkdir "$RUNNER_TEMP/helm-charts"\nbun scripts/ci/fetch-helm-charts.ts "$RUNNER_TEMP/helm-charts"',
    );
    const checkStep = runs.indexOf('bun scripts/ci/check-helm-charts.ts "$RUNNER_TEMP/helm-charts" deploy/terraform');
    expect(testStep).toBeGreaterThanOrEqual(0);
    expect(fetchStep).toBeGreaterThan(testStep);
    expect(checkStep).toBeGreaterThan(fetchStep);
  });

  test('terraform job이 고정한 차트와 까는 차트를 비교하는 terraform test를 폴더나 범위를 바꾸지 않고 돌린다', () => {
    expect(terraformJob.steps).toContainEqual({ name: 'Test (terraform test)', run: 'terraform test' });
  });
});
