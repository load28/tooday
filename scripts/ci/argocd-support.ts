import type { ArgoCdReleaseScheduleSource } from './pinned-argocd-release-schedule.ts';
import { commitShaError } from './pinned-download.ts';
import { type Fields, fields } from './rendered-manifest.ts';
import { isoDate, utcDay, weekdayOf } from './utc-date.ts';

export type Minor = { readonly major: number; readonly minor: number };
export type Release = Minor & { readonly generalAvailability: number };

export const supportLevels = ['eol', 'oldest'] as const;
export type SupportLevel = (typeof supportLevels)[number];

type Read<T> = { readonly value: T } | { readonly error: string };

const scheduleHeader: readonly string[] = ['Release', 'Release Candidate 1', 'General Availability'];
const releaseColumn = 0;
const generalAvailabilityColumn = 2;
const weekdays: readonly string[] = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const months: readonly string[] = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const scheduleDatePattern = new RegExp(
  `^(${weekdays.join('|')}), +(${months.join('|')})\\.? +([1-9]|[12][0-9]|3[01]), +([0-9]{4})$`,
);
const releasePattern = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const imageTagPattern = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;
const delimiterCellPattern = /^:?-+:?$/;
const unescapedPipe = /(?<!\\)\|/;

export const commitErrors = ({ commit }: Pick<ArgoCdReleaseScheduleSource, 'commit'>): string[] => {
  const error = commitShaError(commit);
  return error === undefined
    ? []
    : [`${error} — 일정표는 기본 브랜치에서 고쳐지고 릴리스 태그의 사본에는 그 뒤 마이너 일정이 없을 수 있어 커밋으로 고정한다`];
};

export const scheduleUrl = ({ commit, path }: Pick<ArgoCdReleaseScheduleSource, 'commit' | 'path'>): string =>
  `https://raw.githubusercontent.com/argoproj/argo-cd/${commit}/${path}`;

export const scheduleSource = ({ commit, path }: Pick<ArgoCdReleaseScheduleSource, 'commit' | 'path'>): string =>
  `argoproj/argo-cd ${commit} ${path}`;

const minorName = ({ major, minor }: Minor): string => `${major}.${minor}`;

const shown = (value: string | undefined): string => (value === undefined ? '없음' : JSON.stringify(value));

const cellsOf = (line: string): readonly string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(unescapedPipe)
    .map((cell) => cell.trim());

const isScheduleHeader = (line: string): boolean => {
  const cells = cellsOf(line);
  return scheduleHeader.every((name, index) => cells[index] === name);
};

const isDelimiterRow = (line: string | undefined, columns: number): boolean => {
  const cells = line === undefined ? [] : cellsOf(line);
  return cells.length === columns && cells.every((cell) => delimiterCellPattern.test(cell));
};

const readScheduleDate = (location: string, cell: string): Read<number> => {
  const match = scheduleDatePattern.exec(cell);
  const day = match === null ? undefined : utcDay(Number(match[4]), months.indexOf(match[2] ?? ''), Number(match[3]));
  if (match === null || day === undefined) {
    return { error: `${location}이 "<요일>, <월 세 글자>[.] <일>, <연도>" 꼴의 실제 날짜여야 한다(지금: ${shown(cell)})` };
  }
  const weekday = weekdays[weekdayOf(day)];
  return weekday === match[1]
    ? { value: day }
    : {
        error: `${location}의 요일이 날짜와 다르다(지금: ${shown(cell)}, ${isoDate(day)}은 ${weekday}) — 어느 쪽이 맞는지 판정하지 않는다`,
      };
};

const readRelease = (line: string, lineNumber: number): Read<Release> => {
  const cells = cellsOf(line);
  if (cells.length < scheduleHeader.length) {
    return {
      error: `${lineNumber}행 일정표 행의 칸이 ${scheduleHeader.length}개보다 적다(지금: ${cells.length}개, ${shown(line)}) — 판정에 쓰는 칸이 비어 있다`,
    };
  }
  const releaseCell = cells[releaseColumn] ?? '';
  const release = releasePattern.exec(releaseCell);
  if (release === null) {
    return { error: `${lineNumber}행 Release 칸이 v<주>.<부> 꼴이어야 한다(지금: ${shown(releaseCell)})` };
  }
  const generalAvailability = readScheduleDate(
    `${lineNumber}행 ${releaseCell} General Availability 칸`,
    cells[generalAvailabilityColumn] ?? '',
  );
  if ('error' in generalAvailability) return generalAvailability;
  return { value: { major: Number(release[1]), minor: Number(release[2]), generalAvailability: generalAvailability.value } };
};

const duplicateError = (releases: readonly Release[]): string | undefined => {
  const names = releases.map(minorName);
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  return duplicate === undefined ? undefined : `일정표에 v${duplicate} 행이 둘 이상이다`;
};

export const readReleaseSchedule = (markdown: string): Read<readonly Release[]> => {
  const lines = markdown.split('\n');
  const headers = lines.flatMap((line, index) => (isScheduleHeader(line) ? [index] : []));
  const [header, ...otherHeaders] = headers;
  if (header === undefined || otherHeaders.length > 0) {
    return {
      error: `앞 세 머리 칸이 ${scheduleHeader.join(' / ')}인 일정표가 정확히 하나여야 한다(지금: ${headers.length}개)`,
    };
  }
  const columns = cellsOf(lines[header] ?? '').length;
  if (!isDelimiterRow(lines[header + 1], columns)) {
    return {
      error: `${header + 2}행이 머리 행과 칸 수(${columns})가 같은 구분 행이어야 한다(지금: ${shown(lines[header + 1])})`,
    };
  }
  const bodyStart = header + 2;
  const blank = lines.findIndex((line, index) => index >= bodyStart && line.trim() === '');
  const body = lines.slice(bodyStart, blank === -1 ? lines.length : blank);
  const rows = body.map((line, offset) => readRelease(line, bodyStart + offset + 1));
  const [rowError] = rows.flatMap((row) => ('error' in row ? [row.error] : []));
  if (rowError !== undefined) return { error: rowError };
  const releases = rows.flatMap((row) => ('value' in row ? [row.value] : []));
  const duplicate = duplicateError(releases);
  return duplicate === undefined ? { value: releases } : { error: duplicate };
};

const hasOnlyKey = (value: unknown, key: string): boolean => {
  const object = fields(value);
  return object !== undefined && Object.keys(object).length === 1 && key in object;
};

export const readInstalledMinor = (documents: readonly Fields[]): Read<Minor> => {
  const [values, ...otherDocuments] = documents;
  if (values === undefined || otherDocuments.length > 0) {
    return { error: `객체 문서가 정확히 하나여야 한다(지금: ${documents.length}개)` };
  }
  const image = fields(values.global)?.image;
  if (!hasOnlyKey(values, 'global') || !hasOnlyKey(values.global, 'image') || !hasOnlyKey(image, 'tag')) {
    return {
      error:
        `values가 정확히 global.image.tag 하나만 가져야 한다(지금: ${JSON.stringify(values)}) — ` +
        '차트는 컴포넌트별 image.tag(예: server.image.tag)를 global.image.tag보다 먼저 써서, 다른 값이 있으면 이 파일의 태그와 실제 설치 버전이 갈라질 수 있다',
    };
  }
  const tag = fields(image)?.tag;
  const match = typeof tag === 'string' ? imageTagPattern.exec(tag) : null;
  return match === null
    ? {
        error: `global.image.tag가 v<주>.<부>.<패치> 꼴의 정확한 Argo CD 릴리스 태그여야 한다(지금: ${JSON.stringify(tag)})`,
      }
    : { value: { major: Number(match[1]), minor: Number(match[2]) } };
};

export const isSupportLevel = (value: string): value is SupportLevel => (supportLevels as readonly string[]).includes(value);

const byVersion = (a: Minor, b: Minor): number => a.major - b.major || a.minor - b.minor;

const sameMinor = (a: Minor) => (b: Minor) => a.major === b.major && a.minor === b.minor;

const reasons: Record<SupportLevel, string> = {
  eol: 'Argo CD는 최신 마이너 세 개에만 패치를 내고, 그보다 오래된 마이너는 EOL이라 버그·보안 수정을 받지 못한다',
  oldest: '지원 마이너 중 가장 오래된 것이 되어, 다음 마이너 GA(분기마다 한 번) 때 패치 지원이 끝난다',
};

export const supportResult = (
  installed: Minor,
  schedule: readonly Release[],
  today: number,
  level: SupportLevel,
): { readonly pass: string } | { readonly error: string } => {
  const releases = [...schedule].sort(byVersion);
  const index = releases.findIndex(sameMinor(installed));
  const later = index === -1 ? [] : releases.slice(index + 1);
  const [, oldestFrom, eolFrom] = later;
  if (index === -1 || oldestFrom === undefined || eolFrom === undefined) {
    return {
      error:
        `Argo CD ${minorName(installed)}: 고정한 일정표에 v${minorName(installed)} 행과 그보다 새 마이너 두 개의 GA 예정일이 있어야 한다` +
        `(지금: v${minorName(installed)} 행 ${index === -1 ? '없음' : '있음'}, 더 새 마이너 ${later.length}개) — 판정하지 않는다. ` +
        'scripts/ci/pinned-argocd-release-schedule.ts를 일정이 있는 새 커밋으로 바꾼다',
    };
  }
  const deadlineRelease = level === 'eol' ? eolFrom : oldestFrom;
  const deadline = deadlineRelease.generalAvailability;
  const summary =
    `Argo CD ${minorName(installed)}: ${minorName(oldestFrom)} GA 예정 ${isoDate(oldestFrom.generalAvailability)}(가장 오래된 지원 마이너가 된다), ` +
    `${minorName(eolFrom)} GA 예정 ${isoDate(eolFrom.generalAvailability)}(패치 지원이 끝난다). ` +
    `기준 ${level}의 마감은 ${minorName(deadlineRelease)} GA 예정일인 ${isoDate(deadline)}이고 오늘은 ${isoDate(today)}다`;
  return today < deadline
    ? { pass: `${summary} — 마감 전이다` }
    : {
        error: `${summary} — 마감이 됐거나 지났다. ${reasons[level]}. deploy/terraform/argocd-values.yaml의 Argo CD를 docs/operations/deployment.md "Argo CD 버전" 규칙대로 지원 중인 마이너로 올린다`,
      };
};
