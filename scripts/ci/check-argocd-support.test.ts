import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scheduleSource } from './argocd-support.ts';
import { argoCdReleaseSchedule } from './pinned-argocd-release-schedule.ts';

const script = join(import.meta.dir, 'check-argocd-support.ts');
const repo = join(import.meta.dir, '../..');
const repoValues = join(repo, 'deploy/terraform/argocd-values.yaml');
const workDir = mkdtempSync(join(tmpdir(), 'argocd-support-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const source = scheduleSource(argoCdReleaseSchedule);

const fileOf = (name: string, content: string): string => {
  const file = join(workDir, name);
  writeFileSync(file, content);
  return file;
};

const schedule = fileOf(
  'schedule.md',
  [
    '### Schedule',
    '',
    '| Release | Release Candidate 1    | General Availability  | Release Champion | Release Approver | Checklist |',
    '|---------|------------------------|-----------------------|------------------|------------------|-----------|',
    '| v4.0    | Tuesday, Sep. 14, 2027 | Tuesday, Nov. 2, 2027 | | | |',
    '| v3.9    | Tuesday, Jun. 15, 2027 | Tuesday, Aug. 3, 2027 | |',
    '| v3.8    | Tuesday, Mar. 16, 2027 | Tuesday, May. 4, 2027 | |',
    '| v3.7    | Tuesday, Dec. 15, 2026 | Tuesday, Feb. 2, 2027 | | | |',
    '| v3.6    | Tuesday, Sep. 15, 2026 | Tuesday, Nov. 3, 2026 | | | |',
    '| v3.5    | Tuesday, Jun. 16, 2026 | Tuesday, Aug. 4, 2026 | | | |',
    '',
    'Actual release dates might differ from the plan by a few days.',
  ].join('\n'),
);
const digest = `sha256:${'a'.repeat(64)}`;
const values = fileOf('values.yaml', `global:\n  image:\n    tag: v3.5.13@${digest}\n`);

const run = (...args: readonly string[]) => {
  const result = Bun.spawnSync([process.execPath, script, ...args]);
  return { exitCode: result.exitCode, stdout: result.stdout.toString() };
};

const summary = (level: string, deadlineRelease: string, deadline: string, today: string) =>
  'Argo CD 3.5: 3.7 GA 예정 2027-02-02(가장 오래된 지원 마이너가 된다), 3.8 GA 예정 2027-05-04(패치 지원이 끝난다). ' +
  `기준 ${level}의 마감은 ${deadlineRelease} GA 예정일인 ${deadline}이고 오늘은 ${today}다`;

describe('입력', () => {
  const usage =
    '::error::받은 Argo CD 릴리스 일정 문서 경로, Argo CD values 파일 경로, 오늘 날짜(UTC YYYY-MM-DD), 기준(eol|oldest)을 인자로 준다\n';

  test.each([[[]], [[schedule]], [[schedule, values]], [[schedule, values, '2026-12-21']]])('인자 %j가 모자라다', (args) => {
    expect(run(...args)).toEqual({ exitCode: 1, stdout: usage });
  });

  test.each([['2026-02-30'], ['2026-12-21 '], ['20261221'], ['']])('오늘 날짜 %j는 오류', (today) => {
    expect(run(schedule, values, today, 'eol')).toEqual({
      exitCode: 1,
      stdout: `::error::오늘 날짜가 YYYY-MM-DD 꼴의 실제 날짜여야 한다(지금: ${JSON.stringify(today)})\n`,
    });
  });

  test.each([['extended'], ['EOL'], [' oldest'], ['']])('기준 %j는 오류', (level) => {
    expect(run(schedule, values, '2026-12-21', level)).toEqual({
      exitCode: 1,
      stdout: `::error::기준이 정확히 eol 또는 oldest여야 한다(지금: ${JSON.stringify(level)})\n`,
    });
  });

  test('values 파일의 태그가 틀리면 그 파일을 붙여 오류', () => {
    const bad = fileOf('bad-values.yaml', 'global:\n  image:\n    tag: latest\n');
    expect(run(schedule, bad, '2026-12-21', 'eol')).toEqual({
      exitCode: 1,
      stdout: `::error::${bad}: global.image.tag가 v<주>.<부>.<패치>@sha256:<64자> 꼴의 정확한 Argo CD 릴리스 태그와 다이제스트여야 한다(지금: "latest")\n`,
    });
  });

  test('values 파일에 컴포넌트별 태그가 함께 있으면 오류', () => {
    const component = fileOf(
      'component-values.yaml',
      'global:\n  image:\n    tag: v3.5.13\nserver:\n  image:\n    tag: v3.6.7\n',
    );
    const result = run(schedule, component, '2026-12-21', 'eol');
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toStartWith(
      `::error::${component}: values가 정확히 global.image.tag 하나만 가져야 한다(지금: {"global":{"image":{"tag":"v3.5.13"}},"server":{"image":{"tag":"v3.6.7"}}})`,
    );
  });

  test('values 파일이 YAML이 아니면 그 파일을 붙여 오류', () => {
    const broken = fileOf('broken-values.yaml', 'global: [\n');
    const result = run(schedule, broken, '2026-12-21', 'eol');
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toStartWith(`::error::${broken}: YAML로 읽을 수 없다: `);
  });

  test('values 파일이 비면 오류', () => {
    const empty = fileOf('empty-values.yaml', '');
    expect(run(schedule, empty, '2026-12-21', 'eol')).toEqual({
      exitCode: 1,
      stdout: `::error::${empty}: 객체 문서가 정확히 하나여야 한다(지금: 0개)\n`,
    });
  });

  test('일정표를 읽지 못하면 파일과 출처를 붙여 오류', () => {
    const empty = fileOf('empty.md', '본문뿐이다\n');
    expect(run(empty, values, '2026-12-21', 'eol')).toEqual({
      exitCode: 1,
      stdout: `::error::${empty}(${source}): 앞 세 머리 칸이 Release / Release Candidate 1 / General Availability인 일정표가 정확히 하나여야 한다(지금: 0개)\n`,
    });
  });
});

describe('판정', () => {
  test('같은 문서와 같은 오늘이라도 eol은 통과하고 oldest는 실패한다', () => {
    expect(run(schedule, values, '2027-03-01', 'eol')).toEqual({
      exitCode: 0,
      stdout: `${summary('eol', '3.8', '2027-05-04', '2027-03-01')} — 마감 전이다 (${source})\n`,
    });
    const oldest = run(schedule, values, '2027-03-01', 'oldest');
    expect(oldest.exitCode).toBe(1);
    expect(oldest.stdout).toStartWith(`::error::${summary('oldest', '3.7', '2027-02-02', '2027-03-01')} — 마감이 됐거나 지났다.`);
    expect(oldest.stdout).toEndWith(`(${source})\n`);
  });

  test('오늘 인자로 판정한다', () => {
    expect(run(schedule, values, '2027-02-01', 'oldest').exitCode).toBe(0);
    expect(run(schedule, values, '2027-02-02', 'oldest').exitCode).toBe(1);
    expect(run(schedule, values, '2027-05-03', 'eol').exitCode).toBe(0);
    expect(run(schedule, values, '2027-05-04', 'eol').exitCode).toBe(1);
  });

  test('values 파일의 마이너로 판정한다', () => {
    const newer = fileOf('newer-values.yaml', `global:\n  image:\n    tag: v3.6.7@${digest}\n`);
    expect(run(schedule, newer, '2027-05-04', 'eol').exitCode).toBe(0);
    expect(run(schedule, newer, '2027-08-03', 'eol').exitCode).toBe(1);
  });

  test('지금 main 모양: 저장소의 argocd-values.yaml은 2026-12-21에 두 기준 모두 통과한다', () => {
    for (const level of ['eol', 'oldest']) {
      const result = run(schedule, repoValues, '2026-12-21', level);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toEndWith(`— 마감 전이다 (${source})\n`);
    }
  });
});

describe('CI 연결', () => {
  type Step = { readonly name?: string; readonly run?: string; readonly env?: Record<string, string> };
  const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/security.yml'), 'utf8')) as {
    on: Record<string, unknown>;
    jobs: { 'argocd-version-support': { steps: Step[] } };
  };
  const steps = workflow.jobs['argocd-version-support'].steps;
  const runs = steps.map(({ run }) => run?.trim() ?? '');
  const testStep = runs.indexOf(
    'bun test ./scripts/ci/utc-date.test.ts ./scripts/ci/pinned-download.test.ts ./scripts/ci/argocd-support.test.ts ./scripts/ci/check-argocd-support.test.ts',
  );
  const fetchStep = runs.indexOf('bun scripts/ci/fetch-argocd-release-schedule.ts "$RUNNER_TEMP/argocd-release-schedule.md"');
  const checkStep = runs.indexOf(
    'today="$(date -u +%Y-%m-%d)"\n' +
      'bun scripts/ci/check-argocd-support.ts "$RUNNER_TEMP/argocd-release-schedule.md" deploy/terraform/argocd-values.yaml "$today" "$SUPPORT_LEVEL"',
  );

  test('argocd-version-support job은 테스트 단계, 원문 받기 단계, 검사 단계를 차례로 둔다', () => {
    expect(testStep).toBeGreaterThanOrEqual(0);
    expect(fetchStep).toBeGreaterThan(testStep);
    expect(checkStep).toBeGreaterThan(fetchStep);
  });

  test('주간·수동 실행은 oldest, 그 밖의 이벤트(PR·main 푸시)는 eol로 검사한다', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push', 'schedule', 'workflow_dispatch']);
    expect(steps[checkStep]?.env).toEqual({
      SUPPORT_LEVEL: "${{ (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && 'oldest' || 'eol' }}",
    });
  });
});
