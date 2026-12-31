// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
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
  const all = [...Object.values(insightsFixtures), ...Array.from({ length: 400 }, random)]; const hashes: string[] = []; const none = () => {};
  for (const data of all as any[]) for (const locale of ['ko', 'en'] as const) { const { container, unmount } = render(<I18nProvider value={{ locale, dictionary: getDictionary(locale) }}><InsightsView status="success" data={data} period={28} onPeriodChange={none} onRetry={none} onMoveToToday={none} onComplete={none} pendingTaskIds={new Set(['t1'])} onOpenTask={none} onOpenProject={none} /></I18nProvider>); hashes.push(createHash('sha1').update(container.innerHTML.replace(/_r_[a-z0-9]+_|:r[a-z0-9]+:|«[^»]*»/g, 'ID')).digest('hex')); unmount(); }
  console.log('HASH|' + hashes.length + '|' + new Set(hashes).size + '|' + createHash('sha1').update(hashes.join()).digest('hex')); expect(hashes.length).toBeGreaterThan(800);
}, 60_000);
