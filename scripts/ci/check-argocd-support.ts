import { readFileSync } from 'node:fs';
import {
  isSupportLevel,
  readInstalledMinor,
  readReleaseSchedule,
  scheduleSource,
  supportLevels,
  supportResult,
} from './argocd-support.ts';
import { argoCdReleaseSchedule } from './pinned-argocd-release-schedule.ts';
import { type Fields, readResources } from './rendered-manifest.ts';
import { parseIsoDate } from './utc-date.ts';

const source = scheduleSource(argoCdReleaseSchedule);

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [scheduleInput, valuesInput, todayArgument, level] = process.argv.slice(2);
if (scheduleInput === undefined || valuesInput === undefined || todayArgument === undefined || level === undefined) {
  fail(
    `받은 Argo CD 릴리스 일정 문서 경로, Argo CD values 파일 경로, 오늘 날짜(UTC YYYY-MM-DD), 기준(${supportLevels.join('|')})을 인자로 준다`,
  );
}

const today = parseIsoDate(todayArgument);
if (today === undefined) fail(`오늘 날짜가 YYYY-MM-DD 꼴의 실제 날짜여야 한다(지금: ${JSON.stringify(todayArgument)})`);
if (!isSupportLevel(level)) fail(`기준이 정확히 ${supportLevels.join(' 또는 ')}여야 한다(지금: ${JSON.stringify(level)})`);

const valuesDocuments = (file: string): readonly Fields[] => {
  try {
    return readResources(file);
  } catch (error) {
    return fail(`${file}: ${(error as Error).message}`);
  }
};

const installed = readInstalledMinor(valuesDocuments(valuesInput));
if ('error' in installed) fail(`${valuesInput}: ${installed.error}`);

const schedule = readReleaseSchedule(readFileSync(scheduleInput, 'utf8'));
if ('error' in schedule) fail(`${scheduleInput}(${source}): ${schedule.error}`);

const result = supportResult(installed.value, schedule.value, today, level);
if ('error' in result) fail(`${result.error} (${source})`);

console.log(`${result.pass} (${source})`);
