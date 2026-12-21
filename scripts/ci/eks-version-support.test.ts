import { describe, expect, test } from 'bun:test';
import {
  commitErrors,
  isSupportLevel,
  parseIsoDate,
  readSupportEnds,
  supportResult,
  versionsSource,
  versionsUrl,
} from './eks-version-support.ts';
import { eksKubernetesVersions } from './pinned-eks-kubernetes-versions.ts';

const header = [
  '|Kubernetes version',
  '|Upstream release',
  '|Amazon EKS release',
  '|End of standard support',
  '|End of extended support',
];
const row133 = ['|`1.33`', '|April 23, 2025', '|May 29, 2025', '|July 29, 2026', '|July 29, 2027'];
const row134 = ['|`1.34`', '|August 27, 2025', '|October 2, 2025', '|December 2, 2026', '|December 2, 2027'];

const table = (rows: readonly (readonly string[])[], attributes = '[%header,cols="5"]'): string =>
  [attributes, '|===', ...rows.flatMap((row) => [...row, '']), '|==='].join('\n');

const document = (...tables: readonly string[]): string =>
  ['= Kubernetes versions', '', 'Some text.', '', ...tables, '', '== After'].join('\n');

const calendar = document(table([header, row134, row133]));

const day = (iso: string): number => {
  const value = parseIsoDate(iso);
  if (value === undefined) throw new Error(`테스트 날짜 오류: ${iso}`);
  return value;
};

const withCell = (row: readonly string[], column: number, cell: string): readonly string[] =>
  row.map((value, index) => (index === column ? cell : value));

describe('readSupportEnds', () => {
  test('버전 행의 표준·연장 지원 종료일을 UTC 날짜로 읽는다', () => {
    expect(readSupportEnds(calendar, '1.33')).toEqual({ value: { standard: day('2026-07-29'), extended: day('2027-07-29') } });
    expect(readSupportEnds(calendar, '1.34')).toEqual({ value: { standard: day('2026-12-02'), extended: day('2027-12-02') } });
  });

  test('행 사이 빈 줄이 없어도, 칸 앞뒤 공백이 있어도 같게 읽는다', () => {
    const compact = ['[%header,cols="5"]', '|===', ...header, ...row133.map((cell) => `${cell}  `), '|==='].join('\n');
    expect(readSupportEnds(document(compact), '1.33')).toEqual({
      value: { standard: day('2026-07-29'), extended: day('2027-07-29') },
    });
  });

  test('머리 칸이 다른 표는 달력으로 보지 않는다', () => {
    const other = table([['|Version', '|A', '|B', '|C', '|D'], row133]);
    expect(readSupportEnds(document(other, table([header, row133])), '1.33')).toEqual({
      value: { standard: day('2026-07-29'), extended: day('2027-07-29') },
    });
  });

  const tableCountError = (count: number) =>
    `머리 칸이 Kubernetes version / Upstream release / Amazon EKS release / End of standard support / End of extended support인 릴리스 달력 표가 정확히 하나여야 한다(지금: ${count}개)`;

  test.each([
    ['표 없음', document('본문뿐이다')],
    ['머리 칸 대소문자 다름', document(table([withCell(header, 3, '|End of Standard support'), row133]))],
    ['머리 칸 하나 빠짐', document(table([header.slice(0, 4), row133.slice(0, 4)]))],
    ['머리 칸 순서 바뀜', document(table([[header[0], header[2], header[1], header[3], header[4]].map(String), row133]))],
  ])('%s', (_, adoc) => {
    expect(readSupportEnds(adoc, '1.33')).toEqual({ error: tableCountError(0) });
  });

  test('달력 표가 둘이면 오류', () => {
    expect(readSupportEnds(document(table([header, row133]), table([header, row134])), '1.33')).toEqual({
      error: tableCountError(2),
    });
  });

  test('여닫는 줄이 짝이 맞지 않으면 오류', () => {
    expect(readSupportEnds(`${calendar}\n|===\n`, '1.33')).toEqual({
      error: '|=== 줄이 3개다 — 표를 여닫는 줄이 짝을 이뤄야 한다',
    });
  });

  test.each([
    ['열 수 다름', '[%header,cols="6"]'],
    ['머리 행 표시 없음', '[cols="5"]'],
    ['열 너비 꼴', '[%header,cols="1,1,1,1,1"]'],
    ['속성 줄 없음', ''],
  ])('속성 줄 %s', (_, attributes) => {
    const adoc = document(table([header, row133], attributes));
    const line = adoc.split('\n').indexOf('|===') + 1;
    expect(readSupportEnds(adoc, '1.33')).toEqual({
      error: `${line}행 릴리스 달력 표의 속성 줄이 정확히 [%header,cols="5"]여야 한다(지금: ${JSON.stringify(attributes)}) — 머리 행과 열 수를 이 줄이 정한다`,
    });
  });

  test.each([
    ['한 줄에 두 칸', [...row133.slice(0, 3), '|July 29, 2026 |July 29, 2027'], '"|July 29, 2026 |July 29, 2027"'],
    ['|로 시작하지 않는 이어지는 줄', [...row133.slice(0, 4), 'note', row133[4] ?? ''], '"note"'],
    ['칸 지정자', ['2+|`1.33`', ...row133.slice(2)], '"2+|`1.33`"'],
  ])('칸 형식: %s', (_, row, bad) => {
    const adoc = document(table([header, row]));
    const line = adoc.split('\n').indexOf('|===') + 1;
    expect(readSupportEnds(adoc, '1.33')).toEqual({
      error: `${line}행 릴리스 달력 표: 칸마다 "|"로 시작하고 다른 "|"가 없는 한 줄이어야 한다(지금: ${bad})`,
    });
  });

  test('칸 수가 5의 배수가 아니면 오류', () => {
    const adoc = document(table([header, row133, row134.slice(0, 4)]));
    const line = adoc.split('\n').indexOf('|===') + 1;
    expect(readSupportEnds(adoc, '1.33')).toEqual({ error: `${line}행 릴리스 달력 표: 칸 수가 5의 배수여야 한다(지금: 14)` });
  });

  const rowCountError = (count: number) => `릴리스 달력 표에 버전 칸이 정확히 \`1.33\`인 행이 하나여야 한다(지금: ${count}개)`;

  test.each([
    ['행 없음', [header, row134]],
    ['역따옴표 없음', [header, withCell(row133, 0, '|1.33')]],
    ['뒤에 글이 붙음', [header, withCell(row133, 0, '|`1.33` (deprecated)')]],
    ['다른 버전 접두', [header, withCell(row133, 0, '|`1.330`')]],
    ['버전이 다른 칸에만 있음', [header, [...row134.slice(0, 4), '|`1.33`']]],
  ])('%s', (_, rows) => {
    expect(readSupportEnds(document(table(rows)), '1.33')).toEqual({ error: rowCountError(0) });
  });

  test('행이 둘이면 오류', () => {
    expect(readSupportEnds(document(table([header, row133, row133])), '1.33')).toEqual({ error: rowCountError(2) });
  });

  const standardColumn = '1.33 행 End of standard support';
  const extendedColumn = '1.33 행 End of extended support';

  test.each([
    [3, 'July 2026', standardColumn],
    [4, 'July 2027', extendedColumn],
  ])('%i번 칸 근사값은 판정하지 않는다', (column, cell, name) => {
    expect(readSupportEnds(document(table([header, withCell(row133, column, `|${cell}`)])), '1.33')).toEqual({
      error: `${name}이 월·연도만 있는 근사값이다(지금: ${JSON.stringify(cell)}) — 원문이 정확한 날짜가 알려지면 바꾼다고 한 값이라 판정하지 않는다`,
    });
  });

  test.each([
    ['월 오타', 'Jully 29, 2026'],
    ['월 소문자', 'july 29, 2026'],
    ['월 약어', 'Jul 29, 2026'],
    ['없는 날짜', 'February 30, 2026'],
    ['31일 없는 달', 'June 31, 2026'],
    ['일 앞 0', 'July 09, 2026'],
    ['쉼표 없음', 'July 29 2026'],
    ['숫자 꼴', '2026-07-29'],
    ['빈 칸', ''],
    ['TBD', 'TBD'],
  ])('표준 지원 종료일 %s는 오류', (_, cell) => {
    expect(readSupportEnds(document(table([header, withCell(row133, 3, `|${cell}`)])), '1.33')).toEqual({
      error: `${standardColumn}이 "Month D, YYYY" 꼴의 실제 날짜여야 한다(지금: ${JSON.stringify(cell)})`,
    });
  });

  test('연장 지원 종료일이 없는 날짜면 오류', () => {
    expect(readSupportEnds(document(table([header, withCell(row133, 4, '|February 29, 2027')])), '1.33')).toEqual({
      error: `${extendedColumn}이 "Month D, YYYY" 꼴의 실제 날짜여야 한다(지금: "February 29, 2027")`,
    });
  });

  test('윤년 2월 29일은 읽는다', () => {
    expect(readSupportEnds(document(table([header, withCell(row133, 4, '|February 29, 2028')])), '1.33')).toEqual({
      value: { standard: day('2026-07-29'), extended: day('2028-02-29') },
    });
  });

  test('필요 없는 칸의 형식은 보지 않는다', () => {
    expect(readSupportEnds(document(table([header, withCell(row133, 1, '|April 2025')])), '1.33')).toEqual({
      value: { standard: day('2026-07-29'), extended: day('2027-07-29') },
    });
  });
});

describe('parseIsoDate', () => {
  test.each([
    ['2026-12-21', Date.UTC(2026, 11, 21)],
    ['2028-02-29', Date.UTC(2028, 1, 29)],
    ['1970-01-01', 0],
  ])('%s', (value, time) => {
    expect(parseIsoDate(value)).toBe(time / 86_400_000);
  });

  test.each([
    ['2026-02-29'],
    ['2026-04-31'],
    ['2026-13-01'],
    ['2026-1-01'],
    ['2026-12-21 '],
    [' 2026-12-21'],
    ['20261221'],
    [''],
  ])('%s는 날짜가 아니다', (value) => {
    expect(parseIsoDate(value)).toBeUndefined();
  });
});

describe('isSupportLevel', () => {
  test.each([['extended'], ['standard']])('%s', (value) => {
    expect(isSupportLevel(value)).toBe(true);
  });

  test.each([['Extended'], [' standard'], ['standard '], ['high'], ['']])('%s는 아니다', (value) => {
    expect(isSupportLevel(value)).toBe(false);
  });
});

describe('supportResult', () => {
  const ends = { standard: day('2026-07-29'), extended: day('2027-07-29') };
  const summary = (level: string, deadlineName: string, deadline: string, today: string) =>
    `쿠버네티스 1.33: 표준 지원 종료 2026-07-29, 연장 지원 종료 2027-07-29. 기준 ${level}의 마감은 ${deadlineName}인 ${deadline}이고 오늘은 ${today}다`;
  const extendedError = (today: string) => ({
    error:
      `${summary('extended', '연장 지원 종료일', '2027-07-29', today)} — 마감이 됐거나 지났다. ` +
      '연장 지원 종료일부터 이 버전으로 새 클러스터를 만들 수 없고, 기존 제어 평면은 알림 없이 가장 오래된 지원 버전으로 자동으로 올라간다. ' +
      'deploy/terraform/variables.tf의 kubernetes_version을 지원 중인 버전으로 올린다',
  });
  const standardError = (today: string) => ({
    error:
      `${summary('standard', '표준 지원 종료일 60일 전', '2026-05-30', today)} — 마감이 됐거나 지났다. ` +
      'AWS는 표준 지원 종료일을 최소 60일 전에 알리고, 종료일 UTC 0시부터 클러스터 시간당 연장 지원 요금이 붙는다. ' +
      'deploy/terraform/variables.tf의 kubernetes_version을 지원 중인 버전으로 올린다',
  });

  test.each([['2026-12-21'], ['2027-07-28']])('extended: %s는 연장 지원 종료일 전이라 통과', (today) => {
    expect(supportResult('1.33', ends, day(today), 'extended')).toEqual({
      pass: `${summary('extended', '연장 지원 종료일', '2027-07-29', today)} — 마감 전이다`,
    });
  });

  test.each([['2027-07-29'], ['2027-07-30']])('extended: %s는 실패', (today) => {
    expect(supportResult('1.33', ends, day(today), 'extended')).toEqual(extendedError(today));
  });

  test.each([['2026-01-01'], ['2026-05-29']])('standard: %s는 60일 전보다 앞이라 통과', (today) => {
    expect(supportResult('1.33', ends, day(today), 'standard')).toEqual({
      pass: `${summary('standard', '표준 지원 종료일 60일 전', '2026-05-30', today)} — 마감 전이다`,
    });
  });

  test.each([['2026-05-30'], ['2026-05-31'], ['2026-07-29'], ['2026-12-21']])('standard: %s는 실패', (today) => {
    expect(supportResult('1.33', ends, day(today), 'standard')).toEqual(standardError(today));
  });
});

describe('고정한 출처 데이터', () => {
  test('커밋이 소문자 hex 40자이고 sha256이 소문자 hex 64자다', () => {
    expect(commitErrors(eksKubernetesVersions)).toEqual([]);
    expect(eksKubernetesVersions.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test.each([
    ['39자', '24be9285eda48b5757e4c4a31a027bde218365e'],
    ['41자', '24be9285eda48b5757e4c4a31a027bde218365e4a'],
    ['대문자', '24BE9285EDA48B5757E4C4A31A027BDE218365E4'],
    ['짧은 SHA', '24be928'],
    ['브랜치 이름', 'mainline'],
    ['끝 공백', '24be9285eda48b5757e4c4a31a027bde218365e4 '],
    ['빈 문자열', ''],
  ])('커밋 %s는 오류', (_, commit) => {
    expect(commitErrors({ commit })).toEqual([
      `commit이 소문자 hex 40자 커밋 SHA여야 한다(지금: ${JSON.stringify(commit)}) — 저장소에 태그가 없어 커밋으로 고정한다`,
    ]);
  });

  test('URL과 출처 표기는 커밋과 경로로 만든다', () => {
    const source = { commit: '24be9285eda48b5757e4c4a31a027bde218365e4', path: 'latest/ug/versioning/kubernetes-versions.adoc' };
    expect(versionsUrl(source)).toBe(
      'https://raw.githubusercontent.com/awsdocs/amazon-eks-user-guide/24be9285eda48b5757e4c4a31a027bde218365e4/latest/ug/versioning/kubernetes-versions.adoc',
    );
    expect(versionsSource(source)).toBe(
      'awsdocs/amazon-eks-user-guide 24be9285eda48b5757e4c4a31a027bde218365e4 latest/ug/versioning/kubernetes-versions.adoc',
    );
  });
});
