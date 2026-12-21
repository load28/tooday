import type { EksKubernetesVersionsSource } from './pinned-eks-kubernetes-versions.ts';

export type SupportEnds = { readonly standard: number; readonly extended: number };

export const supportLevels = ['extended', 'standard'] as const;
export type SupportLevel = (typeof supportLevels)[number];

const announcementDays = 60;

const dayMs = 24 * 60 * 60 * 1000;
const delimiter = '|===';
const calendarAttributes = '[%header,cols="5"]';
const calendarHeader: readonly string[] = [
  'Kubernetes version',
  'Upstream release',
  'Amazon EKS release',
  'End of standard support',
  'End of extended support',
];
const standardColumn = 3;
const extendedColumn = 4;
const months: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const exactDatePattern = new RegExp(`^(${months.join('|')}) ([1-9]|[12][0-9]|3[01]), ([0-9]{4})$`);
const approximateDatePattern = new RegExp(`^(${months.join('|')}) [0-9]{4}$`);
const isoDatePattern = /^([0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const commitPattern = /^[0-9a-f]{40}$/;
const cellPattern = /^\|([^|]*)$/;

export const commitErrors = ({ commit }: Pick<EksKubernetesVersionsSource, 'commit'>): string[] =>
  commitPattern.test(commit)
    ? []
    : [`commit이 소문자 hex 40자 커밋 SHA여야 한다(지금: ${JSON.stringify(commit)}) — 저장소에 태그가 없어 커밋으로 고정한다`];

export const versionsUrl = ({ commit, path }: Pick<EksKubernetesVersionsSource, 'commit' | 'path'>): string =>
  `https://raw.githubusercontent.com/awsdocs/amazon-eks-user-guide/${commit}/${path}`;

export const versionsSource = ({ commit, path }: Pick<EksKubernetesVersionsSource, 'commit' | 'path'>): string =>
  `awsdocs/amazon-eks-user-guide ${commit} ${path}`;

const utcDay = (year: number, monthIndex: number, day: number): number | undefined => {
  const date = new Date(Date.UTC(year, monthIndex, day));
  const exists = date.getUTCFullYear() === year && date.getUTCMonth() === monthIndex && date.getUTCDate() === day;
  return exists ? date.getTime() / dayMs : undefined;
};

const isoDate = (day: number): string => new Date(day * dayMs).toISOString().slice(0, 10);

export const parseIsoDate = (value: string): number | undefined => {
  const match = isoDatePattern.exec(value);
  return match === null ? undefined : utcDay(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

type Read<T> = { readonly value: T } | { readonly error: string };

const shown = (value: string | undefined): string => (value === undefined ? '없음' : JSON.stringify(value));

const readCalendarDate = (column: string, cell: string | undefined): Read<number> => {
  const match = cell === undefined ? null : exactDatePattern.exec(cell);
  const day = match === null ? undefined : utcDay(Number(match[3]), months.indexOf(match[1] ?? ''), Number(match[2]));
  if (day !== undefined) return { value: day };
  if (cell !== undefined && approximateDatePattern.test(cell)) {
    return {
      error: `${column}이 월·연도만 있는 근사값이다(지금: ${shown(cell)}) — 원문이 정확한 날짜가 알려지면 바꾼다고 한 값이라 판정하지 않는다`,
    };
  }
  return { error: `${column}이 "Month D, YYYY" 꼴의 실제 날짜여야 한다(지금: ${shown(cell)})` };
};

type Table = { readonly attributes: string | undefined; readonly body: readonly string[]; readonly line: number };

const tablesOf = (lines: readonly string[]): Read<readonly Table[]> => {
  const delimiters = lines.flatMap((line, index) => (line === delimiter ? [index] : []));
  if (delimiters.length % 2 !== 0)
    return { error: `${delimiter} 줄이 ${delimiters.length}개다 — 표를 여닫는 줄이 짝을 이뤄야 한다` };
  const opens = delimiters.filter((_, index) => index % 2 === 0);
  return {
    value: opens.map((open, index) => ({
      attributes: lines[open - 1],
      body: lines.slice(open + 1, delimiters[index * 2 + 1]),
      line: open + 1,
    })),
  };
};

const nonBlank = (body: readonly string[]): readonly string[] => body.filter((line) => line.trim() !== '');

const cellText = (line: string | undefined): string | undefined =>
  line === undefined ? undefined : cellPattern.exec(line)?.[1]?.trim();

const isCalendar = (table: Table): boolean => {
  const lines = nonBlank(table.body);
  return calendarHeader.every((name, index) => cellText(lines[index]) === name);
};

const cellsOf = (table: Table): Read<readonly string[]> => {
  const lines = nonBlank(table.body);
  const cells = lines.flatMap((line) => cellText(line) ?? []);
  if (cells.length !== lines.length) {
    const bad = lines.find((line) => cellText(line) === undefined);
    return { error: `칸마다 "|"로 시작하고 다른 "|"가 없는 한 줄이어야 한다(지금: ${shown(bad)})` };
  }
  if (cells.length % calendarHeader.length !== 0) {
    return { error: `칸 수가 ${calendarHeader.length}의 배수여야 한다(지금: ${cells.length})` };
  }
  return { value: cells };
};

const rowsOf = (cells: readonly string[]): readonly (readonly string[])[] =>
  cells
    .filter((_, index) => index % calendarHeader.length === 0)
    .map((_, row) => cells.slice(row * calendarHeader.length, (row + 1) * calendarHeader.length));

const calendarRowOf = (adoc: string, kubernetesVersion: string): Read<readonly string[]> => {
  const tables = tablesOf(adoc.split('\n'));
  if ('error' in tables) return tables;
  const calendars = tables.value.filter(isCalendar);
  const [calendar, ...otherCalendars] = calendars;
  if (calendar === undefined || otherCalendars.length > 0) {
    return {
      error: `머리 칸이 ${calendarHeader.join(' / ')}인 릴리스 달력 표가 정확히 하나여야 한다(지금: ${calendars.length}개)`,
    };
  }
  if (calendar.attributes !== calendarAttributes) {
    return {
      error: `${calendar.line}행 릴리스 달력 표의 속성 줄이 정확히 ${calendarAttributes}여야 한다(지금: ${JSON.stringify(calendar.attributes)}) — 머리 행과 열 수를 이 줄이 정한다`,
    };
  }
  const cells = cellsOf(calendar);
  if ('error' in cells) return { error: `${calendar.line}행 릴리스 달력 표: ${cells.error}` };
  const versionCell = `\`${kubernetesVersion}\``;
  const rows = rowsOf(cells.value).filter(([version]) => version === versionCell);
  const [row, ...otherRows] = rows;
  if (row === undefined || otherRows.length > 0) {
    return { error: `릴리스 달력 표에 버전 칸이 정확히 ${versionCell}인 행이 하나여야 한다(지금: ${rows.length}개)` };
  }
  return { value: row };
};

export const readSupportEnds = (adoc: string, kubernetesVersion: string): Read<SupportEnds> => {
  const row = calendarRowOf(adoc, kubernetesVersion);
  if ('error' in row) return row;
  const standard = readCalendarDate(`${kubernetesVersion} 행 ${calendarHeader[standardColumn]}`, row.value[standardColumn]);
  if ('error' in standard) return standard;
  const extended = readCalendarDate(`${kubernetesVersion} 행 ${calendarHeader[extendedColumn]}`, row.value[extendedColumn]);
  if ('error' in extended) return extended;
  return { value: { standard: standard.value, extended: extended.value } };
};

export const isSupportLevel = (value: string): value is SupportLevel => (supportLevels as readonly string[]).includes(value);

const deadlineOf = (ends: SupportEnds, level: SupportLevel): number =>
  level === 'extended' ? ends.extended : ends.standard - announcementDays;

const reasons: Record<SupportLevel, string> = {
  extended:
    '연장 지원 종료일부터 이 버전으로 새 클러스터를 만들 수 없고, 기존 제어 평면은 알림 없이 가장 오래된 지원 버전으로 자동으로 올라간다',
  standard: `AWS는 표준 지원 종료일을 최소 ${announcementDays}일 전에 알리고, 종료일 UTC 0시부터 클러스터 시간당 연장 지원 요금이 붙는다`,
};

const deadlineNames: Record<SupportLevel, string> = {
  extended: '연장 지원 종료일',
  standard: `표준 지원 종료일 ${announcementDays}일 전`,
};

export const supportResult = (
  kubernetesVersion: string,
  ends: SupportEnds,
  today: number,
  level: SupportLevel,
): { readonly pass: string } | { readonly error: string } => {
  const deadline = deadlineOf(ends, level);
  const summary =
    `쿠버네티스 ${kubernetesVersion}: 표준 지원 종료 ${isoDate(ends.standard)}, 연장 지원 종료 ${isoDate(ends.extended)}. ` +
    `기준 ${level}의 마감은 ${deadlineNames[level]}인 ${isoDate(deadline)}이고 오늘은 ${isoDate(today)}다`;
  return today < deadline
    ? { pass: `${summary} — 마감 전이다` }
    : {
        error: `${summary} — 마감이 됐거나 지났다. ${reasons[level]}. deploy/terraform/variables.tf의 kubernetes_version을 지원 중인 버전으로 올린다`,
      };
};
