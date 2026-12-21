import { readFileSync } from 'node:fs';
import { isSupportLevel, readSupportEnds, supportLevels, supportResult, versionsSource } from './eks-version-support.ts';
import { eksKubernetesVersions } from './pinned-eks-kubernetes-versions.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';
import { parseIsoDate } from './utc-date.ts';

const { kubernetesVersion } = kubernetesOpenApi;
const source = versionsSource(eksKubernetesVersions);

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [input, todayArgument, level] = process.argv.slice(2);
if (input === undefined || todayArgument === undefined || level === undefined) {
  fail(`받은 Amazon EKS 쿠버네티스 버전 문서 경로, 오늘 날짜(UTC YYYY-MM-DD), 기준(${supportLevels.join('|')})을 인자로 준다`);
}

const today = parseIsoDate(todayArgument);
if (today === undefined) fail(`오늘 날짜가 YYYY-MM-DD 꼴의 실제 날짜여야 한다(지금: ${JSON.stringify(todayArgument)})`);
if (!isSupportLevel(level)) fail(`기준이 정확히 ${supportLevels.join(' 또는 ')}여야 한다(지금: ${JSON.stringify(level)})`);

const ends = readSupportEnds(readFileSync(input, 'utf8'), kubernetesVersion);
if ('error' in ends) fail(`${input}(${source}): ${ends.error}`);

const result = supportResult(kubernetesVersion, ends.value, today, level);
if ('error' in result) fail(`${result.error} (${source})`);

console.log(`${result.pass} (${source})`);
