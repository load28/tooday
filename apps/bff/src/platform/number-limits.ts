export interface UpperBound {
  value: number;
  reason: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const TIMER_MAX_MS = 2 ** 31 - 1;
const TIMER_REASON = '타이머와 PostgreSQL이 받는 가장 긴 시간';

export const TIMER_MS: UpperBound = { value: TIMER_MAX_MS, reason: TIMER_REASON };
export const TIMER_SECONDS: UpperBound = { value: Math.floor(TIMER_MAX_MS / 1000), reason: TIMER_REASON };
export const COOKIE_LIFETIME_MS: UpperBound = { value: 400 * DAY_MS, reason: '쿠키가 살 수 있는 가장 긴 시간, 400일' };
export const TCP_PORT: UpperBound = { value: 65_535, reason: '가장 큰 포트 번호' };
export const REQUEST_BODY_BYTES: UpperBound = { value: 128 * 1024 * 1024, reason: 'Bun이 받는 가장 큰 요청 본문' };
export const SAFE_INTEGER: UpperBound = { value: Number.MAX_SAFE_INTEGER, reason: '정확히 셀 수 있는 가장 큰 정수' };
