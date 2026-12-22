import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { kubernetesOpenApi } from './ci/pinned-kubernetes-openapi.ts';
import { fields } from './ci/rendered-manifest.ts';

const repo = join(import.meta.dir, '..');
const kindConfig = join(repo, 'deploy/local/kind.yaml');
const metricsServerValues = join(repo, 'deploy/terraform/metrics-server-values.yaml');
const argoCdValues = join(repo, 'deploy/terraform/argocd-values.yaml');
const workDir = mkdtempSync(join(tmpdir(), 'local-cluster-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const outcomeOf = (result: Bun.SyncSubprocess<'pipe', 'pipe'>) => ({
  exitCode: result.exitCode,
  stdout: result.stdout.toString().trimEnd(),
  stderr: result.stderr.toString().trimEnd(),
});

const versionOf = (...args: readonly string[]) =>
  outcomeOf(Bun.spawnSync([process.execPath, join(import.meta.dir, 'local-cluster-version.ts'), ...args], { stderr: 'pipe' }));

const yaml = (path: string) => Bun.YAML.parse(readFileSync(path, 'utf8'));
const textAt = (file: string, ...keys: readonly string[]): string => {
  const value = keys.reduce<unknown>((parent, key) => fields(parent)?.[key], yaml(file));
  if (typeof value !== 'string') throw new Error(`${file}: ${keys.join('.')}가 문자열이 아니다(지금: ${JSON.stringify(value)})`);
  return value;
};
const withoutDigest = (tag: string): string => tag.replace(/@sha256:[0-9a-f]{64}$/, '');
const metricsServerTag = withoutDigest(textAt(metricsServerValues, 'image', 'tag'));
const argoCdTag = withoutDigest(textAt(argoCdValues, 'global', 'image', 'tag'));

describe('local-cluster-version.ts', () => {
  const fileOf = (content: string): string => {
    const file = join(workDir, 'input.yaml');
    writeFileSync(file, content);
    return file;
  };
  const passed = (version: string) => ({ exitCode: 0, stdout: version, stderr: '' });
  const failed = (error: string) => ({ exitCode: 1, stdout: '', stderr: error });
  const minor = kubernetesOpenApi.kubernetesVersion;
  const digest = 'a'.repeat(64);

  test('저장소 값: 노드는 운영 클러스터와 같은 마이너, metrics-server와 Argo CD는 운영 values 파일의 태그다', () => {
    const node = versionOf('node', kindConfig);
    expect(node).toEqual(passed(expect.stringMatching(new RegExp(`^v${minor.replace('.', '\\.')}\\.[0-9]+$`))));
    expect(versionOf('metrics-server', metricsServerValues)).toEqual(passed(metricsServerTag));
    expect(versionOf('argocd', argoCdValues)).toEqual(passed(argoCdTag));
  });

  const nodeError = (images: string) =>
    `모든 노드의 image가 똑같이 kindest/node:v${minor}.<패치>@sha256:<64자> 꼴이어야 한다(지금: ${images}) — ` +
    '운영 클러스터의 쿠버네티스 마이너(scripts/ci/pinned-kubernetes-openapi.ts)와 같은 노드 이미지를 kind 릴리스에서 골라 다이제스트까지 적는다';
  const image = `kindest/node:v${minor}.2@sha256:${digest}`;
  const nodes = (...images: readonly (string | undefined)[]) =>
    `nodes:\n${images.map((value) => `  - role: worker\n${value === undefined ? '' : `    image: ${value}\n`}`).join('')}`;

  test('모든 노드의 이미지가 같으면 그 태그의 버전을 준다', () => {
    expect(versionOf('node', fileOf(nodes(image, image)))).toEqual(passed(`v${minor}.2`));
  });

  test.each([
    ['nodes가 없다', 'kind: Cluster\n', '[]'],
    ['뒤 노드에만 이미지가 없다', nodes(image, undefined), `["${image}",null]`],
    ['뒤 노드만 이미지가 다르다', nodes(image, image.replace('.2@', '.3@')), `["${image}","${image.replace('.2@', '.3@')}"]`],
    ['다른 마이너', nodes(image.replace(`v${minor}.`, 'v1.9.')), `["${image.replace(`v${minor}.`, 'v1.9.')}"]`],
    [
      '앞부분만 같은 마이너',
      nodes(image.replace(`v${minor}.`, `v${minor}0.`)),
      `["${image.replace(`v${minor}.`, `v${minor}0.`)}"]`,
    ],
    ['다이제스트 없음', nodes(`kindest/node:v${minor}.2`), `["kindest/node:v${minor}.2"]`],
    ['짧은 다이제스트', nodes(image.slice(0, -1)), `["${image.slice(0, -1)}"]`],
    ['긴 다이제스트', nodes(`${image}a`), `["${image}a"]`],
    ['다른 저장소', nodes(`example/${image}`), `["example/${image}"]`],
  ])('노드 이미지: %s', (_, config, images) => {
    const file = fileOf(config);
    expect(versionOf('node', file)).toEqual(failed(`${file}: ${nodeError(images)}`));
  });

  test('metrics-server: image.tag 말고 다른 값이 있으면 오류', () => {
    const file = fileOf('image:\n  tag: v0.9.2\n  repository: example.com/metrics-server\n');
    expect(versionOf('metrics-server', file)).toEqual(
      failed(
        `${file}: values가 정확히 image.tag 하나만 가져야 한다(지금: {"image":{"tag":"v0.9.2","repository":"example.com/metrics-server"}}) — ` +
          '로컬 클러스터는 이 태그의 릴리스 매니페스트만 설치해서, 다른 값이 있으면 운영과 갈라진다',
      ),
    );
  });

  test.each(['latest', 'v0.9', '0.9.2'])('metrics-server: 정확한 릴리스 태그가 아니면 오류(%s)', (tag) => {
    const file = fileOf(`image:\n  tag: "${tag}"\n`);
    expect(versionOf('metrics-server', file)).toEqual(
      failed(
        `${file}: image.tag가 v<주>.<부>.<패치>@sha256:<64자> 꼴의 정확한 metrics-server 릴리스 태그와 다이제스트여야 한다(지금: "${tag}")`,
      ),
    );
  });

  test.each([[[]], [['node']], [['constructor', kindConfig]]])('인자 %j가 틀리면 오류', (args) => {
    expect(versionOf(...args)).toEqual(failed('node|metrics-server|argocd 중 하나와 버전을 적은 파일 경로를 인자로 준다'));
  });
});

describe('local-cluster.sh', () => {
  const bin = join(workDir, 'bin');
  const calls = join(workDir, 'calls');
  const clustersFile = join(workDir, 'clusters');
  const tmp = join(workDir, 'tmp');
  mkdirSync(bin);
  mkdirSync(tmp);
  const writeCommand = (directory: string, name: string, body: string) => {
    writeFileSync(join(directory, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(directory, name), 0o755);
  };
  const stub = (name: string, body: string) => writeCommand(bin, name, `echo "${name} $*" >>"$CALLS"\n${body}`);
  stub('docker', '');
  stub('kind', 'case "$*" in "get clusters") cat "$CLUSTERS" ;; "create cluster "*) echo tooday >"$CLUSTERS" ;; esac');
  stub(
    'kubectl',
    '[[ "$*" != *"$FAILING_KUBECTL"* ]] || exit 7\n[[ "$*" != *"get nodes -o jsonpath"* ]] || printf "%b" "$NODE_VERSIONS"',
  );
  const brokenBun = join(workDir, 'broken-bun');
  mkdirSync(brokenBun);
  writeCommand(brokenBun, 'bun', '[[ "$2" != "$UNREADABLE" ]] || { echo "$2 버전을 읽지 못했다" >&2; exit 1; }\necho v0.0.0');
  beforeEach(() => writeFileSync(calls, ''));

  const nodeVersion = versionOf('node', kindConfig).stdout;
  const sameVersions = `${nodeVersion}\\n${nodeVersion}\\n`;
  const existingCluster = 'tooday\n';
  const run = (
    command: string,
    { clusters = '', nodeVersions = sameVersions, failingKubectl = 'none', unreadable = '' } = {},
  ) => {
    writeFileSync(clustersFile, clusters);
    const env = {
      PATH: `${bin}:${unreadable === '' ? dirname(process.execPath) : brokenBun}:/usr/bin:/bin`,
      CALLS: calls,
      CLUSTERS: clustersFile,
      TMPDIR: tmp,
      NODE_VERSIONS: nodeVersions,
      FAILING_KUBECTL: failingKubectl,
      UNREADABLE: unreadable,
    };
    const { exitCode, stderr } = outcomeOf(
      Bun.spawnSync(['bash', join(import.meta.dir, 'local-cluster.sh'), command], { env, stderr: 'pipe' }),
    );
    return { exitCode, stderr, leftovers: readdirSync(tmp), calls: readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
  };

  const manifests = (lines: readonly string[]) => lines.flatMap((line) => line.match(/https:\S+/g) ?? []);
  const metricsServer = `https://github.com/kubernetes-sigs/metrics-server/releases/download/${metricsServerTag}/components.yaml`;
  const create = `kind create cluster --config ${kindConfig}`;

  test('up은 클러스터가 없으면 kind.yaml로 만들고 운영 태그의 metrics-server만 받는다', () => {
    const up = run('up');
    expect(up).toMatchObject({ exitCode: 0, stderr: '', leftovers: [] });
    expect(up.calls).toContain(create);
    expect(manifests(up.calls)).toEqual([metricsServer]);
  });

  test('up은 이미 있는 클러스터의 모든 노드가 kind.yaml의 버전이면 다시 만들지 않고 이어서 설치한다', () => {
    const up = run('up', { clusters: existingCluster });
    expect(up).toMatchObject({ exitCode: 0, stderr: '', leftovers: [] });
    expect(up.calls).not.toContain(create);
    expect(manifests(up.calls)).toEqual([metricsServer]);
  });

  test.each([
    ['새로 만든', '', '하나도 보이지 않으면', '', ''],
    ['새로 만든', '', '모두 다르면', 'v1.9.0\\nv1.9.0\\n', 'v1.9.0'],
    ['새로 만든', '', '하나만 다르면', `v1.9.0\\n${nodeVersion}\\n`, `${nodeVersion}, v1.9.0`],
    ['이미 있는', existingCluster, '모두 다르면', 'v1.9.0\\nv1.9.0\\n', 'v1.9.0'],
    ['이미 있는', existingCluster, '하나만 다르면', `v1.9.0\\n${nodeVersion}\\n`, `${nodeVersion}, v1.9.0`],
  ])('up은 %s 클러스터(%j)의 노드 버전이 %s 아무것도 설치하지 않고 멈춘다', (_, clusters, _case, nodeVersions, actual) => {
    const up = run('up', { clusters, nodeVersions });
    expect(up.exitCode).toBe(1);
    expect(up.stderr).toBe(
      `클러스터 tooday의 노드 버전이 ${nodeVersion}여야 한다(지금: ${actual}). ` +
        'deploy/local/kind.yaml 노드 이미지의 태그와 다이제스트가 같은 이미지의 것인지 확인하고, down으로 지운 뒤 up으로 다시 만든다.',
    );
    expect(up.calls.filter((call) => /apply|docker/.test(call))).toEqual([]);
    expect(up.calls.includes(create)).toBe(clusters === '');
  });

  test.each(['', existingCluster])('up은 노드 버전을 조회하지 못하면 아무것도 설치하지 않고 멈춘다(클러스터 %j)', (clusters) => {
    const up = run('up', { clusters, failingKubectl: 'get nodes' });
    expect(up.exitCode).toBe(7);
    expect(up.calls.filter((call) => /apply|docker/.test(call))).toEqual([]);
  });

  test('argocd는 운영 태그의 Argo CD 매니페스트만 받는다', () => {
    const argocd = run('argocd');
    expect(argocd).toMatchObject({ exitCode: 0, stderr: '' });
    expect(manifests(argocd.calls)).toEqual([
      `https://raw.githubusercontent.com/argoproj/argo-cd/${argoCdTag}/manifests/install.yaml`,
    ]);
  });

  test.each([
    ['up', 'node'],
    ['up', 'metrics-server'],
    ['argocd', 'argocd'],
  ])('%s는 %s 버전을 읽지 못하면 다른 도구를 부르지 않고 멈춘다', (command, unreadable) => {
    expect(run(command, { unreadable })).toEqual({
      exitCode: 1,
      stderr: `${unreadable} 버전을 읽지 못했다`,
      leftovers: [],
      calls: [],
    });
  });

  test.each(['up', 'deploy'])('%s는 배포 중간에 실패하면 그 종료 코드로 멈추고 임시 파일을 남기지 않는다', (command) => {
    const failed = run(command, {
      clusters: existingCluster,
      failingKubectl: 'rollout status statefulset/postgres',
    });
    expect(failed).toMatchObject({ exitCode: 7, leftovers: [] });
    expect(failed.calls.at(-1)).toContain('rollout status statefulset/postgres');
  });
});

describe('CI 연결', () => {
  test('checks job이 이 테스트를 돌린다', () => {
    const step = expect.objectContaining({ run: 'bun test ./scripts/local-cluster.test.ts' });
    expect(yaml(join(repo, '.github/workflows/test.yml'))).toMatchObject({
      jobs: { checks: { steps: expect.arrayContaining([step]) } },
    });
  });
});
