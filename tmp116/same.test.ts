import { expect, it } from 'vitest';
import * as now from '@/shared/time';
import * as old from '@/shared/time-old';
const DAYS = Array.from({ length: 366 * 12 }, (_, i) => new Date(2020, 0, 1 + i));
it('날짜', () => {
  for (const d of [...DAYS, new Date(33, 0, 1), new Date(1901, 1, 1), new Date(9999, 11, 31)]) {
    const iso = old.toIsoDate(d);
    expect(now.toIsoDate(d)).toBe(iso);
    expect(now.parseIsoDate(iso).getTime()).toBe(old.parseIsoDate(iso).getTime());
    for (const w of ['long', 'short'] as const) expect(now.formatDateLabel('ko', d, w)).toBe(old.formatDateLabel('ko', d, w));
    expect(now.formatWeekday('ko', d)).toBe(old.formatWeekday('ko', d));
  }
  for (const iso of ['0001-01-01', '0050-03-04', '0999-12-31', '2024-02-29', '9999-12-31']) { expect(now.parseIsoDate(iso).getTime()).toBe(old.parseIsoDate(iso).getTime()); expect(now.toIsoDate(now.parseIsoDate(iso))).toBe(iso); }
});
it('시각', () => {
  for (let m = -10; m <= 1500; m++) { const t = now.minToTime(m); expect(t).toBe(old.minToTime(m)); if (m >= 0 && m < 1440) { expect(now.timeToMin(t)).toBe(old.timeToMin(t)); for (const d of [5, 30, 600]) expect(now.endTime(t, d)).toBe(old.endTime(t, d)); } }
});
it('시간', () => {
  const run = (m: typeof now) => { const s = performance.now(); for (let i = 0; i < 2000; i++) m.formatDateLabel('ko', DAYS[i % 300]!, 'short'); return ((performance.now() - s) / 2).toFixed(1); };
  run(old as never); run(now); console.log(`## 문구 하나 옛 ${run(old as never)}us 새 ${run(now)}us ICU ${process.versions.icu} node ${process.versions.node}`);
});
