import { commitErrors, scheduleUrl } from './argocd-support.ts';
import { argoCdReleaseSchedule } from './pinned-argocd-release-schedule.ts';
import { savePinned } from './pinned-download.ts';

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const [output] = process.argv.slice(2);
if (output === undefined) fail(['받은 Argo CD 릴리스 일정 문서를 저장할 파일 경로를 인자로 준다']);

const [commitError] = commitErrors(argoCdReleaseSchedule);
if (commitError !== undefined) fail([`scripts/ci/pinned-argocd-release-schedule.ts: ${commitError}`]);

const saved = await savePinned([{ url: scheduleUrl(argoCdReleaseSchedule), sha256: argoCdReleaseSchedule.sha256, output }]);
if ('errors' in saved) fail(saved.errors);
for (const message of saved.messages) console.log(message);
