// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { insightsFixtures } from '@/features/insights/insights.fixtures';
import { InsightsView } from '@/features/insights/insights-view';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { createHash } from 'node:crypto';
afterEach(cleanup);
let seed = 7; const r = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }; const n = (max: number) => Math.floor(r() * max); const pick = (a: any) => a[n(a.length)];
const counts = () => { const p = n(4) === 0 ? 0 : n(40); const d = p ? n(p + 1) : 0; return { plannedCount: p, doneCount: d, completionRate: p ? d / p : null }; };
const COLORS = ['blue', 'mint', 'violet', 'amber', 'pink', 'gray', null], B = ['dawn', 'morning', 'afternoon', 'evening'];
function random(): any {
  const base: any = Object.values(insightsFixtures)[0]; const ids = ['a', 'b', 'c', 'd', 'e', 'f', null].filter(() => n(3) > 0);
  return { ...base, insufficient: n(5) === 0, summary: { ...base.summary, completionRate: n(5) ? r() : null, completionRateDelta: n(4) ? r() * 200 - 100 : null },
    daily: base.daily.map((d: any) => { const { completionRate: _c, ...c } = counts(); return { ...d, ...c }; }), byWeekday: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, ...counts() })), byTimeBucket: B.map((bucket) => ({ bucket, ...counts() })),
    byProject: ids.map((projectId) => ({ projectId, name: projectId && n(6) ? `이름 ${projectId}` : null, color: projectId ? pick(COLORS) : null, ...counts() })),
    insights: [{ kind: 'overdue', severity: 'critical', params: { count: n(9) } }, { kind: 'weakTime', severity: 'warning', params: { bucket: pick(B), rate: r(), overallRate: r(), bestBucket: pick(B) } }, { kind: 'weakWeekday', severity: 'warning', params: { weekday: n(7), rate: r(), overallRate: r() } }, { kind: 'stalledProject', severity: 'warning', params: { projectId: 'a', name: '하나', rate: r() } }].filter(() => n(2)),
    overdue: (() => { const tasks = Array.from({ length: n(8) }, (_, i) => ({ id: `t${i}`, projectId: pick(['a', 'b', 'c', 'zz', null]), title: `업무 ${i}`, date: '2026-07-01', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 })); return { count: tasks.length + n(2) * n(5) * (tasks.length ? 1 : 0), tasks }; })() };
}
it('html', () => {
  const all = [emptyInsights({ today: '2026-08-29', days: 28 }), emptyInsights({ today: '2026-08-29', days: 7 }), ...Object.values(insightsFixtures), ...Array.from({ length: 400 }, random)]; const hashes: string[] = []; const none = () => {};
  for (const data of all as any[]) for (const locale of ['ko'] as const) { const { container, unmount } = render(<I18nProvider value={{ locale, dictionary: getDictionary(locale) }}><InsightsView status="success" data={data} period={28} onPeriodChange={none} onRetry={none} onMoveToToday={none} onComplete={none} pendingTaskIds={new Set(['t1'])} onOpenTask={none} onOpenProject={none} /></I18nProvider>); hashes.push(createHash('sha1').update(container.innerHTML.replace(/_r_[a-z0-9]+_|:r[a-z0-9]+:|«[^»]*»/g, 'ID')).digest('hex')); unmount(); }
  console.log('EMPTY|' + hashes.slice(0, 2).join('|')); console.log('HASH|' + hashes.length + '|' + new Set(hashes).size + '|' + createHash('sha1').update(hashes.join()).digest('hex')); expect(hashes.length).toBeGreaterThan(400);
}, 60_000);

const base: any = insightsFixtures.sufficient;
const without = (key: string) => { const { [key]: _gone, ...rest } = base; return rest; };
const CASES: Record<string, any> = {
  ...Object.fromEntries(['daily', 'byTimeBucket', 'byWeekday', 'byProject', 'insights', 'overdue', 'summary', 'period'].map((k) => [`no ${k}`, without(k)])),
  'no overdue.tasks': { ...base, overdue: { count: 3 } },
  ...Object.fromEntries([7, -1, 1.5].map((weekday) => [`weekday ${weekday}`, { ...base, byWeekday: [{ ...base.byWeekday[0], weekday }] }])),
  ...Object.fromEntries([1.2, -0.2].map((completionRate) => [`rate ${completionRate}`, { ...base, byWeekday: [{ ...base.byWeekday[0], completionRate }] }])),
};
it('violations', () => {
  const none = () => {}; const error = console.error; console.error = none; window.addEventListener('error', (e) => e.preventDefault());
  for (const [name, data] of Object.entries(CASES)) {
    let out: string;
    try { const { container } = render(<I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}><InsightsView status="success" data={data} period={28} onPeriodChange={none} onRetry={none} onMoveToToday={none} onComplete={none} pendingTaskIds={new Set()} onOpenTask={none} onOpenProject={none} /></I18nProvider>);
      const row = [...container.querySelectorAll('h3')].find((h) => h.textContent === '요일별 완료율')?.closest('section');
      out = `shown h=${[...container.querySelectorAll('h2,h3')].map((h) => h.textContent).join(',')} | ${row?.querySelectorAll('[role=img]').length} ${row?.querySelector('[role=img]')?.getAttribute('aria-label')} / ${row?.querySelector('[role=img]')?.textContent}`;
    } catch (e: any) { out = `THROWS ${e.message}`; }
    process.stdout.write(`VIO|${name}|${out}\n`); cleanup();
  }
  console.error = error;
});
