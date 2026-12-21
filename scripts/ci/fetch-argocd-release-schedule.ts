import { writeFileSync } from 'node:fs';
import { commitErrors, scheduleUrl } from './argocd-support.ts';
import { argoCdReleaseSchedule } from './pinned-argocd-release-schedule.ts';
import { downloadPinned } from './pinned-download.ts';

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [output] = process.argv.slice(2);
if (output === undefined) fail('받은 Argo CD 릴리스 일정 문서를 저장할 파일 경로를 인자로 준다');

const [commitError] = commitErrors(argoCdReleaseSchedule);
if (commitError !== undefined) fail(`scripts/ci/pinned-argocd-release-schedule.ts: ${commitError}`);

const url = scheduleUrl(argoCdReleaseSchedule);

const download = await downloadPinned({ url, sha256: argoCdReleaseSchedule.sha256 });
if ('error' in download) fail(download.error);

writeFileSync(output, download.content);
console.log(`${url}: sha256 ${argoCdReleaseSchedule.sha256}이 일치하는 ${download.content.length}바이트를 ${output}에 저장했다`);
