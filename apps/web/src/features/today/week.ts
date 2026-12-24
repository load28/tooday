import type { TaskRangeRequest } from '@tooday/shared';
import type { Locale } from '@/shared/i18n';
import { formatDateLabel, formatWeekday, parseIsoDate, toIsoDate } from '@/shared/time';

export type DayCell = {
  /** ISO 날짜 문자열 — React key와 선택 상태의 기준 */
  key: string;
  /** 요일 한 글자 (예: '토') */
  dow: string;
  /** 일(day of month) 숫자 */
  day: number;
  isToday: boolean;
  /** 히어로에 쓰는 전체 날짜 라벨 (예: '5월 3일 토요일') */
  label: string;
};

/** 사람이 고른 날과, 고를 때의 오늘. 둘 다 'YYYY-MM-DD'다. */
export type PickedDay = { date: string; pickedOn: string };

/** 가이드와 동일하게 오늘이 3번째 칸에 오도록 오늘-2일부터 7일 창을 만든다 */
export const WEEK_START_OFFSET = -2;
export const WEEK_LENGTH = 7;
export const TODAY_INDEX = -WEEK_START_OFFSET;

function dateAtOffset(today: string, offset: number): Date {
  const date = parseIsoDate(today);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

/** 주간 창의 양 끝 날짜 — task.range 쿼리 입력. loader와 화면이 같은 값을 계산한다. */
export function weekRange(today: string): TaskRangeRequest {
  return {
    from: toIsoDate(dateAtOffset(today, WEEK_START_OFFSET)),
    to: toIsoDate(dateAtOffset(today, WEEK_START_OFFSET + WEEK_LENGTH - 1)),
  };
}

export function buildWeek(today: string, locale: Locale): DayCell[] {
  return Array.from({ length: WEEK_LENGTH }, (_, i) => {
    const offset = WEEK_START_OFFSET + i;
    const date = dateAtOffset(today, offset);
    return {
      key: toIsoDate(date),
      dow: formatWeekday(locale, date),
      day: date.getDate(),
      isToday: offset === 0,
      label: formatDateLabel(locale, date, 'long'),
    };
  });
}

/** 화면에 보일 날. 고른 날이 없거나 창에서 빠졌으면 오늘이다. 앞날로 골라 둔 날은 오늘이 됐다가 지나가면 놓아주고 오늘을 따라간다. */
export function dayToShow(days: DayCell[], picked: PickedDay | null, today: string): DayCell | undefined {
  const hasPassed = picked !== null && picked.pickedOn < picked.date && picked.date < today;
  const pickedDay = hasPassed ? undefined : days.find((day) => day.key === picked?.date);
  return pickedDay ?? days[TODAY_INDEX];
}
