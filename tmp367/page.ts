import * as now from '../apps/web/src/shared/time';
import * as old from '../apps/web/src/shared/time-old';
let checked = 0;
const wrong: string[] = [];
const same = (what: string, a: unknown, b: unknown) => { checked++; if (a !== b && wrong.push(`${what}: 새 ${a} / 옛 ${b}`)) return; };
const days = Array.from({ length: 366 * 12 }, (_, i) => new Date(2020, 0, 1 + i));
for (const d of days) {
  const iso = old.toIsoDate(d);
  same('iso', now.toIsoDate(d), iso);
  same('parse', now.parseIsoDate(iso).getTime(), old.parseIsoDate(iso).getTime());
  same('long', now.formatDateLabel('ko', d, 'long'), old.formatDateLabel('ko', d, 'long'));
  same('short', now.formatDateLabel('ko', d, 'short'), old.formatDateLabel('ko', d, 'short'));
  same('dow', now.formatWeekday('ko', d), old.formatWeekday('ko', d));
}
for (let m = -10; m <= 1500; m++) {
  const t = now.minToTime(m);
  same('min', t, old.minToTime(m));
  if (m >= 0 && m < 1440) same('toMin', now.timeToMin(t), old.timeToMin(t));
}
const run = (m: typeof now) => { const s = performance.now(); for (let i = 0; i < 2000; i++) m.formatDateLabel('ko', days[i % 300]!, 'short'); return ((performance.now() - s) / 2).toFixed(1); };
run(old as never); run(now);
const time = `옛 ${run(old as never)}us 새 ${run(now)}us`;
void fetch('/done', { method: 'POST', body: JSON.stringify({ checked, wrong: wrong.length, first: wrong.slice(0, 3), time, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, ua: navigator.userAgent, bad: ['2026-02-30', '2026-04-31', '2026-02-32', '2026-13-01'].map((iso) => { try { return now.formatDateLabel('ko', now.parseIsoDate(iso), 'short'); } catch (e) { return (e as Error).name; } }), sample: now.formatDateLabel('ko', new Date(2026, 4, 2), 'short') }) });
