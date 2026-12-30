import * as v from 'valibot';

/** 'YYYY-MM-DD' — 시간대 없는 사용자 로컬 캘린더 날짜. 문자열 비교가 곧 날짜 비교다. */
export const isoDateSchema = v.pipe(v.string(), v.isoDate());

const isCalendarDate = (isoDate: string): boolean => {
  const date = new Date(isoDate);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(isoDate);
};

export const isoDateRequestSchema = v.pipe(isoDateSchema, v.check(isCalendarDate, '달력에 있는 날짜여야 합니다'));

/** 'HH:mm' */
export const isoTimeSchema = v.pipe(v.string(), v.isoTime());

export const idRequestSchema = v.pipe(v.string(), v.uuid('id는 UUID 형식이어야 합니다'), v.toLowerCase());
export const isEntityId = (value: string): boolean => v.is(idRequestSchema, value);
