import { join } from 'node:path';
import { archiveFile, helmCharts } from './helm-charts.ts';
import { savePinned } from './pinned-download.ts';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const [directory] = process.argv.slice(2);
if (directory === undefined) fail(['받은 Helm 차트 묶음을 저장할 폴더 경로를 인자로 준다']);

const saved = await savePinned(
  helmCharts.map((chart) => ({
    url: chart.archiveUrl,
    sha256: chart.pin.sha256,
    output: join(directory, archiveFile(chart)),
  })),
);
if ('errors' in saved) fail(saved.errors);
for (const message of saved.messages) console.log(message);
