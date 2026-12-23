// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import type { Insight } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { sufficientFixture } from '@/features/insights/insights.fixtures';
import { InsightsView } from '@/features/insights/insights-view';
import { getDictionary, I18nProvider } from '@/shared/i18n';

function bars(insights: Insight[]) {
  const { unmount } = render(
    <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>
      <InsightsView status="success" data={{ ...sufficientFixture, insights }} period={28} onPeriodChange={vi.fn()} onRetry={vi.fn()} onMoveToToday={vi.fn()} onComplete={vi.fn()} pendingTaskIds={new Set<string>()} onOpenTask={vi.fn()} onOpenProject={vi.fn()} />
    </I18nProvider>,
  );
  const drawn = new Map(screen.getAllByRole('img').map((bar) => [bar.getAttribute('aria-label') ?? '', bar.outerHTML]));
  unmount();
  return drawn;
}

it('진단이 짚은 시간대와 요일의 막대만 강조한다', () => {
  const plain = bars([]);
  const marked = bars([
    { kind: 'weakTime', severity: 'warning', params: { bucket: 'evening', rate: 0.18, overallRate: 0.62, bestBucket: 'morning' } },
    { kind: 'weakWeekday', severity: 'warning', params: { weekday: 4, rate: 0, overallRate: 1 } },
  ]);
  const changed = [...marked].filter(([label, html]) => plain.get(label) !== html).map(([label]) => label.split(' ')[0]);
  expect(changed).toEqual(['저녁', '금']);
});
