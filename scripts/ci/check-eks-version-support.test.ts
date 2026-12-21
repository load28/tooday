import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { versionsSource } from './eks-version-support.ts';
import { eksKubernetesVersions } from './pinned-eks-kubernetes-versions.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const script = join(import.meta.dir, 'check-eks-version-support.ts');
const repo = join(import.meta.dir, '../..');
const workDir = mkdtempSync(join(tmpdir(), 'eks-version-support-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const { kubernetesVersion } = kubernetesOpenApi;
const source = versionsSource(eksKubernetesVersions);

const calendarFile = (name: string, version: string): string => {
  const file = join(workDir, name);
  writeFileSync(
    file,
    [
      '[%header,cols="5"]',
      '|===',
      '|Kubernetes version',
      '|Upstream release',
      '|Amazon EKS release',
      '|End of standard support',
      '|End of extended support',
      '',
      `|\`${version}\``,
      '|April 23, 2025',
      '|May 29, 2025',
      '|July 29, 2026',
      '|July 29, 2027',
      '|===',
    ].join('\n'),
  );
  return file;
};

const calendar = calendarFile('calendar.adoc', kubernetesVersion);

const run = (...args: readonly string[]) => {
  const result = Bun.spawnSync([process.execPath, script, ...args]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};

const summary = (level: string, deadlineName: string, deadline: string, today: string) =>
  `쿠버네티스 ${kubernetesVersion}: 표준 지원 종료 2026-07-29, 연장 지원 종료 2027-07-29. 기준 ${level}의 마감은 ${deadlineName}인 ${deadline}이고 오늘은 ${today}다`;

describe('입력', () => {
  const usage =
    '::error::받은 Amazon EKS 쿠버네티스 버전 문서 경로, 오늘 날짜(UTC YYYY-MM-DD), 기준(extended|standard)을 인자로 준다\n';

  test.each([[[]], [[calendar]], [[calendar, '2026-12-21']]])('인자 %j가 모자라다', (args) => {
    expect(run(...args)).toEqual({ exitCode: 1, stdout: usage });
  });

  test.each([['2026-02-30'], ['2026-12-21 '], ['20261221'], ['']])('오늘 날짜 %j는 오류', (today) => {
    expect(run(calendar, today, 'extended')).toEqual({
      exitCode: 1,
      stdout: `::error::오늘 날짜가 YYYY-MM-DD 꼴의 실제 날짜여야 한다(지금: ${JSON.stringify(today)})\n`,
    });
  });

  test.each([['high'], ['Extended'], [' standard'], ['']])('기준 %j는 오류', (level) => {
    expect(run(calendar, '2026-12-21', level)).toEqual({
      exitCode: 1,
      stdout: `::error::기준이 정확히 extended 또는 standard여야 한다(지금: ${JSON.stringify(level)})\n`,
    });
  });

  test('고정한 버전의 행이 없으면 파일과 출처를 붙여 오류', () => {
    const other = calendarFile('other.adoc', `${kubernetesVersion}0`);
    expect(run(other, '2026-12-21', 'extended')).toEqual({
      exitCode: 1,
      stdout: `::error::${other}(${source}): 릴리스 달력 표에 버전 칸이 정확히 \`${kubernetesVersion}\`인 행이 하나여야 한다(지금: 0개)\n`,
    });
  });
});

describe('판정', () => {
  test('같은 문서와 같은 오늘이라도 extended는 통과하고 standard는 실패한다', () => {
    expect(run(calendar, '2026-12-21', 'extended')).toEqual({
      exitCode: 0,
      stdout: `${summary('extended', '연장 지원 종료일', '2027-07-29', '2026-12-21')} — 마감 전이다 (${source})\n`,
    });
    const standard = run(calendar, '2026-12-21', 'standard');
    expect(standard.exitCode).toBe(1);
    expect(standard.stdout).toStartWith(
      `::error::${summary('standard', '표준 지원 종료일 60일 전', '2026-05-30', '2026-12-21')} — 마감이 됐거나 지났다.`,
    );
    expect(standard.stdout).toEndWith(`(${source})\n`);
  });

  test('오늘 인자로 판정한다', () => {
    expect(run(calendar, '2026-05-29', 'standard').exitCode).toBe(0);
    expect(run(calendar, '2026-05-30', 'standard').exitCode).toBe(1);
    expect(run(calendar, '2027-07-28', 'extended').exitCode).toBe(0);
    expect(run(calendar, '2027-07-29', 'extended').exitCode).toBe(1);
  });
});

describe('CI 연결', () => {
  type Step = { readonly name?: string; readonly run?: string; readonly env?: Record<string, string> };
  const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/security.yml'), 'utf8')) as {
    on: Record<string, unknown>;
    jobs: { 'eks-version-support': { steps: Step[] } };
  };
  const steps = workflow.jobs['eks-version-support'].steps;
  const runs = steps.map(({ run }) => run?.trim() ?? '');
  const testStep = runs.indexOf(
    'bun test ./scripts/ci/utc-date.test.ts ./scripts/ci/pinned-download.test.ts ./scripts/ci/eks-version-support.test.ts ./scripts/ci/check-eks-version-support.test.ts',
  );
  const fetchStep = runs.indexOf('bun scripts/ci/fetch-eks-kubernetes-versions.ts "$RUNNER_TEMP/eks-kubernetes-versions.adoc"');
  const checkStep = runs.indexOf(
    'today="$(date -u +%Y-%m-%d)"\n' +
      'bun scripts/ci/check-eks-version-support.ts "$RUNNER_TEMP/eks-kubernetes-versions.adoc" "$today" "$SUPPORT_LEVEL"',
  );

  test('eks-version-support job은 테스트 단계, 원문 받기 단계, 검사 단계를 차례로 둔다', () => {
    expect(testStep).toBeGreaterThanOrEqual(0);
    expect(fetchStep).toBeGreaterThan(testStep);
    expect(checkStep).toBeGreaterThan(fetchStep);
  });

  test('주간·수동 실행은 standard, 그 밖의 이벤트(PR·main 푸시)는 extended로 검사한다', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push', 'schedule', 'workflow_dispatch']);
    expect(steps[checkStep]?.env).toEqual({
      SUPPORT_LEVEL:
        "${{ (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && 'standard' || 'extended' }}",
    });
  });
});
