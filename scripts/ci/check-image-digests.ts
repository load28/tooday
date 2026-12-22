import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { archiveFile, type HelmChart, helmCharts, type Result, readImageRepository } from './helm-charts.ts';
import { type DownloadFailure, downloadPinned } from './pinned-download.ts';
import { readResources } from './rendered-manifest.ts';

const imageIndexTypes = 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const adviceOf = (values: string): Record<DownloadFailure, string> => ({
  unavailable:
    '레지스트리에서 받지 못해 다이제스트를 비교하지 못했다. ' +
    `404면 ${values}의 태그가 레지스트리에 있는지 확인하고, 그 밖에는 레지스트리 쪽 실패이니 실패한 job을 다시 돌린다`,
  mismatch: `${values}의 태그와 다이제스트가 같은 이미지의 것인지, 레지스트리의 태그가 옮겨졌는지 확인한다`,
});

const [archives, terraform] = process.argv.slice(2);
if (archives === undefined || terraform === undefined) {
  fail(['받은 Helm 차트 묶음 폴더 경로와 values 파일이 있는 Terraform 폴더 경로를 인자로 준다']);
}

const check = async (chart: HelmChart): Promise<Result> => {
  const archive = join(archives, archiveFile(chart));
  const repository = await readImageRepository(readFileSync(archive), chart);
  if ('error' in repository) return { error: `${archive}: ${repository.error}` };
  const values = join(terraform, chart.valuesFile);
  const image = chart.readImageTag(readResources(values));
  if ('error' in image) return { error: `${values}: ${image.error}` };
  const { registry, name } = repository.value;
  const { tag, digest } = image.value;
  const url = `https://${registry}/v2/${name}/manifests/${tag}`;
  const index = await downloadPinned({ url, sha256: digest, accept: imageIndexTypes });
  return 'error' in index
    ? { error: `${index.error}. ${adviceOf(values)[index.failure]}` }
    : { pass: `${registry}/${name}:${tag}: 레지스트리의 태그가 ${values}에 적은 다이제스트를 가리킨다(sha256:${digest})` };
};

const results = await Promise.all(helmCharts.map(check));
const errors = results.flatMap((result) => ('error' in result ? [result.error] : []));
if (errors.length > 0) fail(errors);
for (const result of results) if ('pass' in result) console.log(result.pass);
