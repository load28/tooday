import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appVersionResult, archiveFile, type HelmChart, helmCharts, type Result, readChart } from './helm-charts.ts';
import { readResources } from './rendered-manifest.ts';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const [archives, terraform] = process.argv.slice(2);
if (archives === undefined || terraform === undefined) {
  fail(['받은 Helm 차트 묶음 폴더 경로와 values 파일이 있는 Terraform 폴더 경로를 인자로 준다']);
}

const check = async (chart: HelmChart): Promise<Result> => {
  const archive = join(archives, archiveFile(chart));
  const metadata = await readChart(readFileSync(archive), chart.pin);
  if ('error' in metadata) return { error: `${archive}: ${metadata.error}` };
  const values = join(terraform, chart.valuesFile);
  const image = chart.readImageTag(readResources(values));
  if ('error' in image) return { error: `${values}: ${image.error}` };
  return appVersionResult(metadata.value, chart.pin, image.value.tag);
};

const results = await Promise.all(helmCharts.map(check));
const errors = results.flatMap((result) => ('error' in result ? [result.error] : []));
if (errors.length > 0) fail(errors);
for (const result of results) if ('pass' in result) console.log(result.pass);
