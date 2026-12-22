import { describe, expect, test } from 'bun:test';
import {
  commitErrors,
  isSupportLevel,
  type Release,
  readInstalledMinor,
  readReleaseSchedule,
  scheduleSource,
  scheduleUrl,
  supportResult,
} from './argocd-support.ts';
import { argoCdReleaseSchedule } from './pinned-argocd-release-schedule.ts';
import { parseIsoDate } from './utc-date.ts';

const header = '| Release | Release Candidate 1    | General Availability  | Release Champion | Checklist |';
const delimiter = '|---------|------------------------|-----------------------|------------------|-----------|';
const rows: Record<string, string> = {
  'v3.8': '| v3.8    | Tuesday, Mar. 16, 2027 | Tuesday, May. 4, 2027 | |',
  'v3.7': '| v3.7    | Tuesday, Dec. 15, 2026 | Tuesday, Feb. 2, 2027 | [Someone](https://example.com) | |',
  'v3.6': '| v3.6    | Tuesday, Sep. 15, 2026 | Tuesday, Nov. 3, 2026 | | |',
  'v3.5': '| v3.5    | Tuesday, Jun. 16, 2026 | Tuesday, Aug. 4, 2026 | | |',
  'v3.0': '| v3.0    | Monday, Mar. 17, 2025  | Tuesday, May 6, 2025  | | |',
  'v2.11': '| v2.11   | Friday, Apr. 5,  2024  | Monday, May 6, 2024   | | |',
};
const row = (release: string): string => rows[release] ?? '';

const scheduleOf = (...body: readonly string[]): string =>
  [
    '# Release Process And Cadence',
    '',
    '### Schedule',
    '',
    header,
    delimiter,
    ...body,
    '',
    'Actual release dates might differ.',
  ].join('\n');

const schedule = scheduleOf(row('v3.8'), row('v3.7'), row('v3.6'), row('v3.5'));

const day = (iso: string): number => {
  const value = parseIsoDate(iso);
  if (value === undefined) throw new Error(`테스트 날짜 오류: ${iso}`);
  return value;
};

const release = (major: number, minor: number, generalAvailability: string): Release => ({
  major,
  minor,
  generalAvailability: day(generalAvailability),
});

describe('readReleaseSchedule', () => {
  test('일정표의 릴리스와 GA 예정일을 표 순서대로 읽는다', () => {
    expect(readReleaseSchedule(schedule)).toEqual({
      value: [release(3, 8, '2027-05-04'), release(3, 7, '2027-02-02'), release(3, 6, '2026-11-03'), release(3, 5, '2026-08-04')],
    });
  });

  test('GA 칸 안의 연속 공백을 받는다(원문 v2.11 행의 Release Candidate 1 칸 "Friday, Apr. 5,  2024" 꼴)', () => {
    expect(readReleaseSchedule(scheduleOf('| v3.5 | x | Tuesday,  Aug.  4,  2026 |'))).toEqual({
      value: [release(3, 5, '2026-08-04')],
    });
  });

  test('점 없는 월과 두 자리 부 버전을 읽는다', () => {
    expect(readReleaseSchedule(scheduleOf(row('v3.0'), row('v2.11')))).toEqual({
      value: [release(3, 0, '2025-05-06'), release(2, 11, '2024-05-06')],
    });
  });

  test('앞뒤 | 가 없는 행과 이스케이프한 | 가 든 칸을 GFM 표처럼 읽는다', () => {
    const markdown = scheduleOf(
      'v3.5 | Tuesday, Jun. 16, 2026 | Tuesday, Aug. 4, 2026',
      '| v3.6 | a \\| b | Tuesday, Nov. 3, 2026 |',
    );
    expect(readReleaseSchedule(markdown)).toEqual({ value: [release(3, 5, '2026-08-04'), release(3, 6, '2026-11-03')] });
  });

  test('Release Candidate 1 칸은 읽지 않는다', () => {
    expect(readReleaseSchedule(scheduleOf('| v3.5 | 미정 | Tuesday, Aug. 4, 2026 |'))).toEqual({
      value: [release(3, 5, '2026-08-04')],
    });
  });

  test('표는 빈 줄에서 끝난다', () => {
    const markdown = [header, delimiter, row('v3.5'), '', '| v9.9 | 표 밖 |'].join('\n');
    expect(readReleaseSchedule(markdown)).toEqual({ value: [release(3, 5, '2026-08-04')] });
  });

  const tableCountError = (count: number) =>
    `앞 세 머리 칸이 Release / Release Candidate 1 / General Availability인 일정표가 정확히 하나여야 한다(지금: ${count}개)`;

  test.each([
    ['표 없음', '본문뿐이다'],
    [
      '머리 칸 대소문자 다름',
      [header.replace('General Availability', 'General availability'), delimiter, row('v3.5')].join('\n'),
    ],
    ['머리 칸 순서 바뀜', ['| Release | General Availability | Release Candidate 1 |', '|-|-|-|', row('v3.5')].join('\n')],
  ])('%s', (_, markdown) => {
    expect(readReleaseSchedule(markdown)).toEqual({ error: tableCountError(0) });
  });

  test('일정표가 둘이면 오류', () => {
    expect(readReleaseSchedule(`${schedule}\n\n${schedule}`)).toEqual({ error: tableCountError(2) });
  });

  test.each([
    ['구분 행 없음', [header, row('v3.5')]],
    ['구분 행 칸 수 다름', [header, '|---|---|---|', row('v3.5')]],
    ['구분 칸에 다른 글자', [header, delimiter.replace('|---------|', '|---x-----|'), row('v3.5')]],
    ['하이픈 없는 구분 칸', [header, '|:|---|---|---|---|', row('v3.5')]],
    ['빈 구분 칸', [header, '||---|---|---|---|', row('v3.5')]],
  ])('%s', (_, lines) => {
    expect(readReleaseSchedule(lines.join('\n'))).toEqual({
      error: `2행이 머리 행과 칸 수(5)가 같은 구분 행이어야 한다(지금: ${JSON.stringify(lines[1])})`,
    });
  });

  test('정렬 콜론이 있는 구분 행을 받는다', () => {
    expect(readReleaseSchedule([header, '|:--|:-:|--:|---|---|', row('v3.5')].join('\n'))).toEqual({
      value: [release(3, 5, '2026-08-04')],
    });
  });

  test('칸이 셋보다 적은 행은 빈 칸으로 채우지 않고 오류', () => {
    const short = '| v3.6 | Tuesday, Sep. 15, 2026 |';
    expect(readReleaseSchedule([header, delimiter, row('v3.5'), short].join('\n'))).toEqual({
      error: `4행 일정표 행의 칸이 3개보다 적다(지금: 2개, ${JSON.stringify(short)}) — 판정에 쓰는 칸이 비어 있다`,
    });
  });

  test.each([['3.5'], ['v3.5.0'], ['v03.5'], ['v3.05'], ['V3.5'], ['v3'], ['']])('Release 칸 %j는 오류', (cell) => {
    expect(readReleaseSchedule([header, delimiter, `| ${cell} | x | Tuesday, Aug. 4, 2026 |`].join('\n'))).toEqual({
      error: `3행 Release 칸이 v<주>.<부> 꼴이어야 한다(지금: ${JSON.stringify(cell)})`,
    });
  });

  test.each([
    ['Tuesday, Feb. 30, 2027'],
    ['Tuesday, August 4, 2026'],
    ['Tuesday, Aug 4 2026'],
    ['Tue, Aug. 4, 2026'],
    ['Aug. 4, 2026'],
    ['2026-08-04'],
    ['Tuesday, Aug.. 4, 2026'],
    ['TBD'],
    [''],
  ])('GA 칸 %j는 오류', (cell) => {
    expect(readReleaseSchedule([header, delimiter, `| v3.5 | x | ${cell} |`].join('\n'))).toEqual({
      error: `3행 v3.5 General Availability 칸이 "<요일>, <월 세 글자>[.] <일>, <연도>" 꼴의 실제 날짜여야 한다(지금: ${JSON.stringify(cell)})`,
    });
  });

  test('요일이 날짜와 다르면 오류', () => {
    expect(readReleaseSchedule([header, delimiter, '| v3.5 | x | Wednesday, Aug. 4, 2026 |'].join('\n'))).toEqual({
      error:
        '3행 v3.5 General Availability 칸의 요일이 날짜와 다르다(지금: "Wednesday, Aug. 4, 2026", 2026-08-04은 Tuesday) — 어느 쪽이 맞는지 판정하지 않는다',
    });
  });

  test('같은 릴리스 행이 둘이면 오류', () => {
    expect(readReleaseSchedule(scheduleOf(row('v3.6'), row('v3.5'), row('v3.6')))).toEqual({
      error: '일정표에 v3.6 행이 둘 이상이다',
    });
  });
});

describe('readInstalledMinor', () => {
  const digest = `@sha256:${'a'.repeat(64)}`;
  const valuesOf = (tag: unknown) => [{ global: { image: { tag } } }];

  test('global.image.tag의 주·부 버전을 읽는다', () => {
    expect(readInstalledMinor(valuesOf(`v3.5.13${digest}`))).toEqual({ value: { major: 3, minor: 5 } });
    expect(readInstalledMinor(valuesOf(`v10.0.0${digest}`))).toEqual({ value: { major: 10, minor: 0 } });
  });

  const tagError = (shown: string) => ({
    error: `global.image.tag가 v<주>.<부>.<패치>@sha256:<64자> 꼴의 정확한 Argo CD 릴리스 태그와 다이제스트여야 한다(지금: ${shown})`,
  });

  test.each([
    [`3.5.13${digest}`],
    [`v3.5${digest}`],
    [`v3.5.13-rc1${digest}`],
    [`v3.5.13+build${digest}`],
    [`v03.5.13${digest}`],
    [`v3.5.013${digest}`],
    [`latest${digest}`],
    [` v3.5.13${digest}`],
    [`v3.5.13${digest} `],
    ['v3.5.13'],
    [digest.slice(1)],
    [`v3.5.13${digest.slice(0, -1)}`],
    [`v3.5.13${digest}a`],
    [`v3.5.13${digest.toUpperCase()}`],
    [`v3.5.13${digest.replace('sha256', 'sha512')}`],
    [''],
  ])('태그 %j는 오류', (tag) => {
    expect(readInstalledMinor(valuesOf(tag))).toEqual(tagError(JSON.stringify(tag)));
  });

  test('문자열이 아닌 태그는 오류', () => {
    expect(readInstalledMinor(valuesOf(3.5))).toEqual(tagError('3.5'));
  });

  test('태그가 null이면 오류', () => {
    expect(readInstalledMinor(valuesOf(null))).toEqual(tagError('null'));
  });

  test.each([
    ['컴포넌트별 태그가 함께 있음', { global: { image: { tag: 'v3.5.13' } }, server: { image: { tag: 'v3.6.7' } } }],
    ['다른 최상위 키가 함께 있음', { global: { image: { tag: 'v3.5.13' } }, controller: { replicas: 2 } }],
    ['global에 다른 키가 함께 있음', { global: { image: { tag: 'v3.5.13' }, domain: 'argocd.example.com' } }],
    ['image에 다른 키가 함께 있음', { global: { image: { tag: 'v3.5.13', repository: 'example.com/argocd' } } }],
    ['태그 없음', { global: { image: { repository: 'quay.io/argoproj/argocd' } } }],
    ['global 없음', { image: { tag: 'v3.5.13' } }],
    ['image가 객체 아님', { global: { image: 'quay.io/argoproj/argocd:v3.5.13' } }],
    ['빈 객체', {}],
  ])('values가 정확히 global.image.tag 하나가 아니면 오류: %s', (_, values) => {
    expect(readInstalledMinor([values])).toEqual({
      error:
        `values가 정확히 global.image.tag 하나만 가져야 한다(지금: ${JSON.stringify(values)}) — ` +
        '차트는 컴포넌트별 image.tag(예: server.image.tag)를 global.image.tag보다 먼저 써서, 다른 값이 있으면 이 파일의 태그와 실제 설치 버전이 갈라질 수 있다',
    });
  });

  test.each([
    ['문서 없음', []],
    ['문서 둘', [...valuesOf('v3.5.13'), ...valuesOf('v3.5.13')]],
  ])('%s는 오류', (_, documents) => {
    expect(readInstalledMinor(documents)).toEqual({ error: `객체 문서가 정확히 하나여야 한다(지금: ${documents.length}개)` });
  });
});

describe('isSupportLevel', () => {
  test.each([['eol'], ['oldest']])('%s', (value) => {
    expect(isSupportLevel(value)).toBe(true);
  });

  test.each([['EOL'], [' oldest'], ['oldest '], ['extended'], ['']])('%s는 아니다', (value) => {
    expect(isSupportLevel(value)).toBe(false);
  });
});

describe('supportResult', () => {
  const releases = [
    release(3, 8, '2027-05-04'),
    release(3, 7, '2027-02-02'),
    release(3, 6, '2026-11-03'),
    release(3, 5, '2026-08-04'),
  ];
  const installed = { major: 3, minor: 5 };
  const summary = (level: string, deadlineRelease: string, deadline: string, today: string) =>
    'Argo CD 3.5: 3.7 GA 예정 2027-02-02(가장 오래된 지원 마이너가 된다), 3.8 GA 예정 2027-05-04(패치 지원이 끝난다). ' +
    `기준 ${level}의 마감은 ${deadlineRelease} GA 예정일인 ${deadline}이고 오늘은 ${today}다`;
  const upgrade =
    'deploy/terraform/argocd-values.yaml의 Argo CD를 docs/operations/deployment.md "Argo CD 버전" 규칙대로 지원 중인 마이너로 올린다';

  test.each([['2026-12-21'], ['2027-05-03']])('eol: %s는 셋째로 새 마이너 GA 전이라 통과', (today) => {
    expect(supportResult(installed, releases, day(today), 'eol')).toEqual({
      pass: `${summary('eol', '3.8', '2027-05-04', today)} — 마감 전이다`,
    });
  });

  test.each([['2027-05-04'], ['2027-05-05']])('eol: %s는 실패', (today) => {
    expect(supportResult(installed, releases, day(today), 'eol')).toEqual({
      error:
        `${summary('eol', '3.8', '2027-05-04', today)} — 마감이 됐거나 지났다. ` +
        `Argo CD는 최신 마이너 세 개에만 패치를 내고, 그보다 오래된 마이너는 EOL이라 버그·보안 수정을 받지 못한다. ${upgrade}`,
    });
  });

  test.each([['2026-12-21'], ['2027-02-01']])('oldest: %s는 둘째로 새 마이너 GA 전이라 통과', (today) => {
    expect(supportResult(installed, releases, day(today), 'oldest')).toEqual({
      pass: `${summary('oldest', '3.7', '2027-02-02', today)} — 마감 전이다`,
    });
  });

  test.each([['2027-02-02'], ['2027-05-04']])('oldest: %s는 실패', (today) => {
    expect(supportResult(installed, releases, day(today), 'oldest')).toEqual({
      error:
        `${summary('oldest', '3.7', '2027-02-02', today)} — 마감이 됐거나 지났다. ` +
        `지원 마이너 중 가장 오래된 것이 되어, 다음 마이너 GA(분기마다 한 번) 때 패치 지원이 끝난다. ${upgrade}`,
    });
  });

  test('표 순서가 아니라 주·부 버전 숫자 순으로 더 새 마이너를 고른다', () => {
    const shuffled = [
      release(3, 10, '2027-11-02'),
      release(3, 9, '2027-08-03'),
      release(4, 0, '2028-02-01'),
      release(3, 8, '2027-05-04'),
    ];
    expect(supportResult({ major: 3, minor: 8 }, shuffled, day('2026-12-21'), 'eol')).toEqual({
      pass:
        'Argo CD 3.8: 3.10 GA 예정 2027-11-02(가장 오래된 지원 마이너가 된다), 4.0 GA 예정 2028-02-01(패치 지원이 끝난다). ' +
        '기준 eol의 마감은 4.0 GA 예정일인 2028-02-01이고 오늘은 2026-12-21다 — 마감 전이다',
    });
  });

  test('같은 부 번호에 주 번호만 다른 행이 있어도 주·부를 함께 비교한다', () => {
    const acrossMajors = [
      release(2, 6, '2023-02-06'),
      release(2, 7, '2023-05-01'),
      release(2, 8, '2023-08-07'),
      release(3, 6, '2026-11-03'),
      release(3, 7, '2027-02-02'),
      release(3, 8, '2027-05-04'),
      release(3, 9, '2027-08-03'),
    ];
    expect(supportResult({ major: 3, minor: 6 }, acrossMajors, day('2026-12-21'), 'eol')).toEqual({
      pass:
        'Argo CD 3.6: 3.8 GA 예정 2027-05-04(가장 오래된 지원 마이너가 된다), 3.9 GA 예정 2027-08-03(패치 지원이 끝난다). ' +
        '기준 eol의 마감은 3.9 GA 예정일인 2027-08-03이고 오늘은 2026-12-21다 — 마감 전이다',
    });
    expect(supportResult({ major: 2, minor: 6 }, acrossMajors, day('2023-04-01'), 'oldest')).toEqual({
      pass:
        'Argo CD 2.6: 2.8 GA 예정 2023-08-07(가장 오래된 지원 마이너가 된다), 3.6 GA 예정 2026-11-03(패치 지원이 끝난다). ' +
        '기준 oldest의 마감은 2.8 GA 예정일인 2023-08-07이고 오늘은 2023-04-01다 — 마감 전이다',
    });
  });

  const undecided = (shown: string, present: string, laterCount: number) => ({
    error:
      `Argo CD ${shown}: 고정한 일정표에 v${shown} 행과 그보다 새 마이너 두 개의 GA 예정일이 있어야 한다` +
      `(지금: v${shown} 행 ${present}, 더 새 마이너 ${laterCount}개) — 판정하지 않는다. ` +
      'scripts/ci/pinned-argocd-release-schedule.ts를 일정이 있는 새 커밋으로 바꾼다',
  });

  test.each([['eol'], ['oldest']] as const)('%s: 지금 마이너 행이 없으면 판정하지 않는다', (level) => {
    expect(supportResult({ major: 3, minor: 4 }, releases, day('2026-01-01'), level)).toEqual(undecided('3.4', '없음', 0));
  });

  test.each([
    ['eol', 3, 6, 2],
    ['oldest', 3, 6, 2],
    ['eol', 3, 7, 1],
    ['oldest', 3, 8, 0],
  ] as const)('%s: %i.%i보다 새 마이너가 셋보다 적으면 판정하지 않는다', (level, major, minor, laterCount) => {
    expect(supportResult({ major, minor }, releases, day('2026-01-01'), level)).toEqual(
      undecided(`${major}.${minor}`, '있음', laterCount),
    );
  });
});

describe('고정한 출처 데이터', () => {
  test('커밋이 소문자 hex 40자이고 sha256이 소문자 hex 64자다', () => {
    expect(commitErrors(argoCdReleaseSchedule)).toEqual([]);
    expect(argoCdReleaseSchedule.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test.each([
    ['짧은 SHA', 'c61503c'],
    ['브랜치 이름', 'master'],
    ['태그', 'v3.5.13'],
  ])('커밋 %s는 오류', (_, commit) => {
    expect(commitErrors({ commit })).toEqual([
      `commit이 소문자 hex 40자 커밋 SHA여야 한다(지금: ${JSON.stringify(commit)}) — 일정표는 기본 브랜치에서 고쳐지고 릴리스 태그의 사본에는 그 뒤 마이너 일정이 없을 수 있어 커밋으로 고정한다`,
    ]);
  });

  test('URL과 출처 표기는 커밋과 경로로 만든다', () => {
    const source = {
      commit: 'c61503c21e927d3fd9152f329cdc932a0e5c810d',
      path: 'docs/developer-guide/release-process-and-cadence.md',
    };
    expect(scheduleUrl(source)).toBe(
      'https://raw.githubusercontent.com/argoproj/argo-cd/c61503c21e927d3fd9152f329cdc932a0e5c810d/docs/developer-guide/release-process-and-cadence.md',
    );
    expect(scheduleSource(source)).toBe(
      'argoproj/argo-cd c61503c21e927d3fd9152f329cdc932a0e5c810d docs/developer-guide/release-process-and-cadence.md',
    );
  });
});
