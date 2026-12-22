export type Read<T> = { readonly value: T } | { readonly error: string };

export type TableRow = { readonly lineNumber: number; readonly line: string; readonly cells: readonly string[] };

export type TableSelector = { readonly name: string; readonly isHeader: (cells: readonly string[]) => boolean };

const delimiterCellPattern = /^:?-+:?$/;
const unescapedPipe = /(?<!\\)\|/;

const shown = (value: string | undefined): string => (value === undefined ? '없음' : JSON.stringify(value));

const cellsOf = (line: string): readonly string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(unescapedPipe)
    .map((cell) => cell.trim());

const isDelimiterRow = (row: TableRow | undefined, columns: number): boolean =>
  row !== undefined && row.cells.length === columns && row.cells.every((cell) => delimiterCellPattern.test(cell));

export const readTable = (markdown: string, { name, isHeader }: TableSelector): Read<readonly TableRow[]> => {
  const rows = markdown.split('\n').map((line, index) => ({ lineNumber: index + 1, line, cells: cellsOf(line) }));
  const headers = rows.filter(({ cells }) => isHeader(cells));
  const [header, ...otherHeaders] = headers;
  if (header === undefined || otherHeaders.length > 0) {
    return { error: `${name}가 정확히 하나여야 한다(지금: ${headers.length}개)` };
  }
  const columns = header.cells.length;
  const [delimiter, ...rest] = rows.slice(header.lineNumber);
  if (!isDelimiterRow(delimiter, columns)) {
    return {
      error: `${header.lineNumber + 1}행이 머리 행과 칸 수(${columns})가 같은 구분 행이어야 한다(지금: ${shown(delimiter?.line)})`,
    };
  }
  const blank = rest.findIndex(({ line }) => line.trim() === '');
  return { value: blank === -1 ? rest : rest.slice(0, blank) };
};
