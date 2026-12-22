import { describe, expect, test } from 'bun:test';
import { readTable } from './markdown-table.ts';

const header = '| Name | Value |';
const delimiter = '|------|-------|';
const selector = { name: 'Name 표', isHeader: (cells: readonly string[]) => cells[0] === 'Name' };
const read = (...lines: readonly string[]) => readTable(lines.join('\n'), selector);

describe('readTable', () => {
  test('본문 행을 원문 행 번호·원문 줄·칸과 함께 순서대로 읽는다', () => {
    expect(read('# 제목', '', header, delimiter, '| a | 1 |', '| b | 2 |')).toEqual({
      value: [
        { lineNumber: 5, line: '| a | 1 |', cells: ['a', '1'] },
        { lineNumber: 6, line: '| b | 2 |', cells: ['b', '2'] },
      ],
    });
  });

  test('빈 줄에서 끝난다', () => {
    expect(read(header, delimiter, '| a | 1 |', '  ', '| b | 2 |')).toEqual({
      value: [{ lineNumber: 3, line: '| a | 1 |', cells: ['a', '1'] }],
    });
  });

  test('본문 행이 없으면 빈 목록', () => {
    expect(read(header, delimiter)).toEqual({ value: [] });
    expect(read(header, delimiter, '', '| a | 1 |')).toEqual({ value: [] });
  });

  test.each([
    ['앞뒤 | 가 없는 행', 'a | 1', ['a', '1']],
    ['이스케이프한 | 가 든 칸', '| a \\| b | 1 |', ['a \\| b', '1']],
    ['이스케이프한 | 로 끝나는 행', '| a | 1 \\|', ['a', '1 \\|']],
    ['빈 칸', '| a | |', ['a', '']],
    ['칸 수가 머리와 다른 행', '| a | 1 | 2 |', ['a', '1', '2']],
  ])('%s', (_, line, cells) => {
    expect(read(header, delimiter, line)).toEqual({ value: [{ lineNumber: 3, line, cells }] });
  });

  test.each([
    ['없음', 0, ['본문뿐이다']],
    ['둘', 2, [header, delimiter, '', header, delimiter]],
  ])('머리 행이 %s이면 오류', (_, count, lines) => {
    expect(read(...lines)).toEqual({ error: `Name 표가 정확히 하나여야 한다(지금: ${count}개)` });
  });

  test.each([
    ['구분 행이 아닌 줄', '| a | 1 |'],
    ['칸 수가 다른 구분 행', '|---|'],
    ['하이픈 없는 칸', '|:|---|'],
  ])('머리 다음이 %s이면 오류', (_, line) => {
    expect(read(header, line)).toEqual({
      error: `2행이 머리 행과 칸 수(2)가 같은 구분 행이어야 한다(지금: ${JSON.stringify(line)})`,
    });
  });

  test('머리 행이 마지막 줄이면 오류', () => {
    expect(read(header)).toEqual({ error: '2행이 머리 행과 칸 수(2)가 같은 구분 행이어야 한다(지금: 없음)' });
  });

  test('정렬 콜론이 있는 구분 행을 받는다', () => {
    expect(read(header, '|:-:|--:|', '| a | 1 |')).toEqual({
      value: [{ lineNumber: 3, line: '| a | 1 |', cells: ['a', '1'] }],
    });
  });
});
