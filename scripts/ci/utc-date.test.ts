import { describe, expect, test } from 'bun:test';
import { isoDate, parseIsoDate, utcDay, weekdayOf } from './utc-date.ts';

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


describe('utcDay', () => {
  test.each([
    [2026, 11, 21, Date.UTC(2026, 11, 21)],
    [2028, 1, 29, Date.UTC(2028, 1, 29)],
  ])('%i년 %i월(0부터) %i일', (year, monthIndex, day, time) => {
    expect(utcDay(year, monthIndex, day)).toBe(time / 86_400_000);
  });

  test.each([
    [2026, 1, 29],
    [2026, 3, 31],
    [2026, 12, 1],
    [2026, 0, 0],
  ])('%i년 %i월(0부터) %i일은 없는 날짜다', (year, monthIndex, day) => {
    expect(utcDay(year, monthIndex, day)).toBeUndefined();
  });
});

describe('isoDate', () => {
  test.each([['2026-12-21'], ['2028-02-29'], ['1970-01-01']])('%s를 되돌린다', (value) => {
    expect(isoDate(Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8))) / 86_400_000)).toBe(
      value,
    );
  });
});

describe('weekdayOf', () => {
  test.each([
    ['1970-01-01', 4],
    ['2026-08-04', 2],
    ['2024-04-05', 5],
    ['2026-12-20', 0],
    ['2026-12-19', 6],
  ])('%s는 요일 %i(일요일 0)', (value, weekday) => {
    const day = parseIsoDate(value);
    expect(day === undefined ? undefined : weekdayOf(day)).toBe(weekday);
  });
});
