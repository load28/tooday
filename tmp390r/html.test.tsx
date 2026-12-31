// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { InsightsView } from '@/features/insights/insights-view';
import { getDictionary, I18nProvider } from '@/shared/i18n';
const none = () => {};
const show = (data: any, locale: any) => render(<I18nProvider value={{ locale, dictionary: getDictionary(locale) }}><InsightsView status="success" data={data} period={data.period?.days ?? 28} onPeriodChange={none} onRetry={none} onMoveToToday={none} onComplete={none} pendingTaskIds={new Set(['o1'])} onOpenTask={none} onOpenProject={none} /></I18nProvider>);
const say = (line: string) => process.stdout.write(`${line}\n`);
const all: any[] = JSON.parse(readFileSync('/tmp/r-responses.json', 'utf8'));
it('html', () => {
  const extra = all.slice(0, 200).map((d: any, i: number) => ({ ...d, byProject: d.byProject.map((p: any, j: number) => ((i + j) % 3 ? p : { ...p, name: null, color: null })) }));
  for (const locale of ['ko', 'en']) {
    const hashes = [...all, ...extra].map((d) => { const { container, unmount } = show(d, locale); const h = createHash('sha1').update(container.innerHTML.replace(/_r_[a-z0-9]+_|:r[a-z0-9]+:|«[^»]*»/g, 'ID')).digest('hex'); unmount(); return h; });
    say(`R|HTML|${locale}|${hashes.length}|${new Set(hashes).size}|${createHash('sha1').update(hashes.join()).digest('hex')}`);
  }
  expect(all.length).toBe(600);
}, 300_000);
it('violations', () => {
  const base = all.find((d) => !d.insufficient && d.overdue.tasks.length > 0 && d.insights.length > 1);
  const cut = (k: string, o: any = base) => { const { [k]: _x, ...rest } = o; return rest; };
  const err = console.error; console.error = none; window.addEventListener('error', (e) => e.preventDefault());
  const cases: [string, any][] = [...['daily', 'byTimeBucket', 'byWeekday', 'byProject', 'insights', 'summary', 'period', 'overdue'].map((k): [string, any] => [k, cut(k)]), ['overdue.tasks', { ...base, overdue: { count: 3 } }], ['weekday 7', { ...base, byWeekday: [{ ...base.byWeekday[0], weekday: 7 }] }], ['weekday 1.5', { ...base, byWeekday: [{ ...base.byWeekday[0], weekday: 1.5 }] }], ['rate 1.2', { ...base, byWeekday: [{ ...base.byWeekday[0], completionRate: 1.2 }] }],
    ['insufficient, no daily/byTimeBucket/byWeekday', { ...cut('daily', cut('byTimeBucket', cut('byWeekday'))), insufficient: true }]];
  for (const [name, data] of cases) { let out = ''; try { const { container } = show(data, 'ko'); const row = [...container.querySelectorAll('h3')].find((h) => h.textContent?.startsWith('요일별'))?.closest('section')?.querySelector('[role=img]'); out = `뜸 ${row?.getAttribute('aria-label')} / ${row?.textContent}`; } catch (e: any) { out = `오류 ${e.message}`; } say(`R|VIO|${name}|${out}`); cleanup(); }
  console.error = err;
});
