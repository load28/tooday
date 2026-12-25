import * as now from '../apps/web/src/shared/time.ts';
import * as opened from '../apps/web/src/shared/time-old.ts';
const say = (f: () => unknown) => { try { return String(f()); } catch (e) { return (e as Error).name; } };
export function compareZone(old: typeof opened) {
  let checked = 0; const wrong: string[] = [];
  const same = (w: string, a: unknown, b: unknown) => { checked++; if (a !== b) wrong.push(`${w}: 새 ${a} / 옛 ${b}`); };
  let before = 0; let noMidnight = 0;
  for (let i = 0; i < 4392; i++) {
    const d = new Date(2020, 0, 1 + i); const iso = old.toIsoDate(d);
    same('iso', now.toIsoDate(d), iso);
    same('parse', now.parseIsoDate(iso).getTime(), old.parseIsoDate(iso).getTime());
    if (d.getHours() !== 0) noMidnight++;
    if (d.getTimezoneOffset() !== before || d.getHours() !== 0 || i % 13 === 0) {
      const late = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
      for (const x of [d, late]) { same('iso2', now.toIsoDate(x), old.toIsoDate(x)); for (const w of ['long', 'short'] as const) same(w, now.formatDateLabel('ko', x, w), old.formatDateLabel('ko', x, w)); same('dow', now.formatWeekday('ko', x), old.formatWeekday('ko', x)); }
    }
    before = d.getTimezoneOffset();
  }
  for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m++) { const t = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; same('toMin', now.timeToMin(t), old.timeToMin(t)); if (m % 7 === 0) for (const d of [1, 15, 45, 120, 1440, 100000]) same('end', now.endTime(t, d), old.endTime(t, d)); }
  return { checked, wrong, noMidnight };
}
export function odd(old: typeof opened = opened) {
  const rows: string[] = [];
  for (const s of ['', '9:00', '24:00', '29:59', '09:00:30', '9', 'ab:cd']) rows.push(`시각 ${JSON.stringify(s)} toMin 새 ${say(() => now.timeToMin(s))} 옛 ${say(() => old.timeToMin(s))} | end 새 ${say(() => now.endTime(s, 30))} 옛 ${say(() => old.endTime(s, 30))}`);
  for (const s of ['', '2026-02-30', '2026-02-29', '2026-04-31', '2026-02-32', '2026-13-01', '2026-5-2', '0000-01-01', '2026-05-02T10:00']) rows.push(`날짜 ${JSON.stringify(s)} 새 ${say(() => now.formatDateLabel('ko', now.parseIsoDate(s), 'short'))} 옛 ${say(() => old.formatDateLabel('ko', old.parseIsoDate(s), 'short'))}`);
  return rows;
}
