import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { archiveFile, type HelmChart, helmCharts } from './helm-charts.ts';

const workDir = mkdtempSync(join(tmpdir(), 'image-digests-'));
const archives = join(workDir, 'archives');
const terraform = join(workDir, 'terraform');
mkdirSync(archives);
mkdirSync(terraform);
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const accept = 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json';
const sha256Of = (content: string): string => createHash('sha256').update(content).digest('hex');

const registry = join(workDir, 'registry.ts');
writeFileSync(registry, 'globalThis.fetch = async (url, { headers }) => new Response(url + " " + headers.Accept);\n');
const unavailableOnce = join(workDir, 'unavailable-once.ts');
writeFileSync(
  unavailableOnce,
  `const seen = new Set();
Bun.sleep = async () => {};
globalThis.fetch = async (url, { headers }) => {
  if (seen.has(url)) return new Response(url + " " + headers.Accept);
  seen.add(url);
  return new Response("", { status: 503 });
};\n`,
);
const limited = join(workDir, 'limited.ts');
writeFileSync(limited, 'Bun.sleep = async () => {}; globalThis.fetch = async () => new Response("", { status: 429 });\n');
const cutOff = join(workDir, 'cut-off.ts');
writeFileSync(
  cutOff,
  'Bun.sleep = async () => {}; globalThis.fetch = async () => new Response(new ReadableStream({ start: (body) => body.error(new Error("cut off")) }));\n',
);
const otherFormat = '<html></html>';
const page = join(workDir, 'page.ts');
writeFileSync(page, `globalThis.fetch = async () => new Response(${JSON.stringify(otherFormat)});\n`);

const run = (args: readonly string[], preload = registry) => {
  const script = join(import.meta.dir, 'check-image-digests.ts');
  const result = Bun.spawnSync([process.execPath, '--preload', preload, script, ...args], { env: {} });
  return { exitCode: result.exitCode, lines: result.stdout.toString().trimEnd().split('\n') };
};

type Images = Record<HelmChart['release'], { readonly repository: unknown; readonly tag: string }>;

const images: Images = {
  argocd: { repository: 'registry.example.com/argo/cd', tag: 'v3.6.7' },
  metrics_server: { repository: 'registry.example.org/metrics-server', tag: 'v0.9.2' },
};
const urls = {
  argocd: 'https://registry.example.com/v2/argo/cd/manifests/v3.6.7',
  metrics_server: 'https://registry.example.org/v2/metrics-server/manifests/v0.9.2',
};
const digests = { argocd: sha256Of(`${urls.argocd} ${accept}`), metrics_server: sha256Of(`${urls.metrics_server} ${accept}`) };
const wrong = 'a'.repeat(64);

const valuesOf = {
  argocd: (image: unknown) => JSON.stringify({ global: { image } }),
  metrics_server: (image: unknown) => JSON.stringify({ image }),
};

const check = async (pinned: Record<HelmChart['release'], string>, repositories: Images = images, preload = registry) => {
  for (const chart of helmCharts) {
    const { repository, tag } = repositories[chart.release];
    const defaults = { [`${chart.pin.chart}/values.yaml`]: valuesOf[chart.release]({ repository, tag: '' }) };
    await Bun.Archive.write(join(archives, archiveFile(chart)), defaults, { compress: 'gzip' });
    writeFileSync(join(terraform, chart.valuesFile), valuesOf[chart.release]({ tag: `${tag}@sha256:${pinned[chart.release]}` }));
  }
  return run([archives, terraform], preload);
};

const valuesFiles = { argocd: 'argocd-values.yaml', metrics_server: 'metrics-server-values.yaml' };
const releases = helmCharts.map(({ release }) => release);

const mismatch = (release: HelmChart['release'], expected: string, actual: string) =>
  `::error::${urls[release]}: sha256이 정확히 ${expected}이어야 한다(지금: ${actual}) — 고정한 원문과 다른 파일은 쓰지 않는다. ` +
  `${join(terraform, valuesFiles[release])}의 태그와 다이제스트가 같은 이미지의 것인지, 레지스트리의 태그가 옮겨졌는지 확인한다`;
const unavailable = (release: HelmChart['release'], reason: string) =>
  `::error::${urls[release]}: ${reason}. 레지스트리에서 받지 못해 다이제스트를 비교하지 못했다. ` +
  `404면 ${join(terraform, valuesFiles[release])}의 태그가 레지스트리에 있는지 확인하고, 그 밖에는 레지스트리 쪽 실패이니 실패한 job을 다시 돌린다`;

describe('check-image-digests.ts', () => {
  test.each([[[]], [['archives']]])('인자 %j가 모자라면 오류', (args) => {
    expect(run(args)).toEqual({
      exitCode: 1,
      lines: ['::error::받은 Helm 차트 묶음 폴더 경로와 values 파일이 있는 Terraform 폴더 경로를 인자로 준다'],
    });
  });

  test('차트가 기본으로 쓰는 저장소의 그 태그가 두 다이제스트를 가리키면 통과한다', async () => {
    expect(await check(digests)).toEqual({
      exitCode: 0,
      lines: [
        `registry.example.com/argo/cd:v3.6.7: 레지스트리의 태그가 ${join(terraform, 'argocd-values.yaml')}에 적은 다이제스트를 가리킨다(sha256:${digests.argocd})`,
        `registry.example.org/metrics-server:v0.9.2: 레지스트리의 태그가 ${join(terraform, 'metrics-server-values.yaml')}에 적은 다이제스트를 가리킨다(sha256:${digests.metrics_server})`,
      ],
    });
  });

  test('레지스트리의 첫 답이 503이면 같은 형식을 다시 요청해 통과한다', async () => {
    expect((await check(digests, images, unavailableOnce)).exitCode).toBe(0);
  });

  test.each(releases)('%s 태그만 다른 다이제스트를 가리켜도 실패한다', async (release) => {
    expect(await check({ ...digests, [release]: wrong })).toEqual({
      exitCode: 1,
      lines: [mismatch(release, wrong, digests[release])],
    });
  });

  test.each(releases)('%s 태그만 올리고 다이제스트를 그대로 두면 실패한다', async (release) => {
    const raised = { ...images, [release]: { ...images[release], tag: 'v9.9.9' } };
    const { exitCode, lines } = await check(digests, raised);
    expect(exitCode).toBe(1);
    expect(lines).toEqual([expect.stringContaining(`/manifests/v9.9.9: sha256이 정확히 ${digests[release]}이어야 한다`)]);
  });

  test('두 다이제스트를 서로 바꿔 적으면 둘 다 실패한다', async () => {
    expect(await check({ argocd: digests.metrics_server, metrics_server: digests.argocd })).toEqual({
      exitCode: 1,
      lines: [
        mismatch('argocd', digests.metrics_server, digests.argocd),
        mismatch('metrics_server', digests.argocd, digests.metrics_server),
      ],
    });
  });

  test('레지스트리가 200으로 다른 내용을 주면 실패한다', async () => {
    expect(await check(digests, images, page)).toEqual({
      exitCode: 1,
      lines: releases.map((release) => mismatch(release, digests[release], sha256Of(otherFormat))),
    });
  });

  test.each([
    ['429를 주면', limited, 'HTTP 429로 받지 못했다'],
    ['본문을 보내다 끊으면', cutOff, '받을 수 없다: cut off'],
  ])('레지스트리가 %s 다이제스트 불일치가 아니라 받지 못했다고 알리고 실패한다', async (_, preload, reason) => {
    expect(await check(digests, images, preload)).toEqual({
      exitCode: 1,
      lines: releases.map((release) => unavailable(release, reason)),
    });
  });

  test.each([undefined, '', 'argocd', 'argo/cd', 'registry.example.com/argo/cd:v1', 'https://registry.example.com/argo/cd'])(
    '차트의 기본 저장소 %j를 읽을 수 없으면 요청하지 않고 실패한다',
    async (repository) => {
      const { exitCode, lines } = await check(digests, { ...images, argocd: { ...images.argocd, repository } });
      expect(exitCode).toBe(1);
      expect(lines).toEqual([
        `::error::${join(archives, 'argocd.tgz')}: argo-cd/values.yaml의 global.image.repository가 <레지스트리 호스트>/<이름> 꼴이어야 한다(지금: ${JSON.stringify(repository)})`,
      ]);
    },
  );

  test('values 파일에 다이제스트가 없으면 실패한다', async () => {
    await check(digests);
    const values = join(terraform, 'metrics-server-values.yaml');
    writeFileSync(values, valuesOf.metrics_server({ tag: 'v0.9.2' }));
    const { exitCode, lines } = run([archives, terraform]);
    expect(exitCode).toBe(1);
    expect(lines).toEqual([expect.stringContaining(`::error::${values}: image.tag가 v<주>.<부>.<패치>@sha256:<64자> 꼴`)]);
  });
});

test('CI 연결: checks job이 차트 묶음을 받은 뒤 테스트와 검사를 차례로 돌린다', () => {
  const workflow = Bun.YAML.parse(readFileSync(join(import.meta.dir, '../../.github/workflows/test.yml'), 'utf8')) as {
    jobs: { checks: { steps: { readonly run?: string }[] } };
  };
  const runs = workflow.jobs.checks.steps.map(({ run: command }) => command?.trim() ?? '');
  const fetchStep = runs.findIndex((command) =>
    command.includes('bun scripts/ci/fetch-helm-charts.ts "$RUNNER_TEMP/helm-charts"'),
  );
  const testStep = runs.indexOf('bun test ./scripts/ci/check-image-digests.test.ts');
  const checkStep = runs.indexOf('bun scripts/ci/check-image-digests.ts "$RUNNER_TEMP/helm-charts" deploy/terraform');
  expect(fetchStep).toBeGreaterThanOrEqual(0);
  expect(testStep).toBeGreaterThan(fetchStep);
  expect(checkStep).toBeGreaterThan(testStep);
});
