import type { Locale, Messages } from '@/shared/i18n';

const DAY_MIN = 24 * 60;

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

/** 로컬 기준 'YYYY-MM-DD' — 서버 계약(taskSchema.date)과 같은 표현. 문자열 비교가 곧 날짜 비교다. */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}

/** 서버 계약('YYYY-MM-DD')을 로컬 자정 Date로 파싱 — toIsoDate의 역. (date-only ISO → 로컬 00:00) */
export function parseIsoDate(iso: string): Date {
  return new Date(`${iso}T00:00`);
}

/** 표시용 날짜 라벨 — locale에 맞춰 '5월 2일 토요일'(long) / '5월 2일 (토)'(short) */
export function formatDateLabel(locale: Locale, date: Date, weekday: 'long' | 'short' = 'long'): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday }).format(date);
}

/** 요일 약칭 — locale에 맞춰 '토' */
export function formatWeekday(locale: Locale, date: Date): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date);
}

/** 'HH:mm' → 자정 기준 분 */
export function timeToMin(time: string): number {
  const [hour, minute] = time.split(':');
  return Number(hour) * 60 + Number(minute);
}

/** 분 → 'HH:mm' — 하루(0–24시) 안으로 클램프한다 */
export function minToTime(total: number): string {
  const clamped = Math.max(0, Math.min(DAY_MIN, total));
  return `${twoDigits(Math.floor(clamped / 60))}:${twoDigits(clamped % 60)}`;
}

/** 시작 시각 + 기간(분) → 종료 시각 'HH:mm' — 클램프·경계는 minToTime에 위임 */
export function endTime(startAt: string, durationMin: number): string {
  return minToTime(timeToMin(startAt) + durationMin);
}

/** 기간(분)을 로컬 문구로 — '30분' / '2시간' / '1시간 30분' */
export function formatDuration(t: Messages, durationMin: number): string {
  if (durationMin < 60) return t.common.duration.minutes({ min: durationMin });
  const hour = Math.floor(durationMin / 60);
  const min = durationMin % 60;
  return min === 0 ? t.common.duration.hours({ hour }) : t.common.duration.hoursMinutes({ hour, min });
}
