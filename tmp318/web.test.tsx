// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { it } from 'vitest';
import { describeInsight } from '@/features/insights/insight-text';
import { InsightsView } from '@/features/insights/insights-view';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const dictionary = getDictionary('ko');
const read = (path: string) => readFileSync(path, 'utf8').split('\n').map((line) => JSON.parse(line));
const none = () => {};

it('문구와 화면을 적는다', { timeout: 300_000 }, () => {
  const source = process.env.TMP_IN as string;
  const out = process.env.TMP_OUT as string;
  const texts = read(`${source}.all`).map((insights) => JSON.stringify(insights.map((insight: never) => [(insight as { kind: string }).kind, describeInsight(dictionary, insight)])));
  writeFileSync(`${out}.texts`, texts.join('\n'));
  const pages = read(`${source}.full`).map((data) => {
    const opened: string[] = [];
    const { container } = render(
      <I18nProvider value={{ locale: 'ko', dictionary }}>
        <InsightsView status="success" data={data} period={data.period.days} onPeriodChange={none} onRetry={none} onMoveToToday={none} onComplete={none} pendingTaskIds={new Set<string>()} onOpenTask={none} onOpenProject={(id) => opened.push(id)} />
      </I18nProvider>,
    );
    const html = container.innerHTML;
    const stalled = data.insights.find((insight: { kind: string }) => insight.kind === 'stalledProject');
    if (stalled) {
      const title = describeInsight(dictionary, stalled).title;
      const node = [...container.querySelectorAll('li *')].find((el) => el.children.length === 0 && el.textContent === title);
      if (node) fireEvent.click(node);
    }
    cleanup();
    return JSON.stringify({ html, opened, stalled: Boolean(stalled) });
  });
  writeFileSync(`${out}.pages`, pages.join('\n'));
  const parsed = pages.map((page) => JSON.parse(page));
  console.log('문구 줄', texts.length, '화면', pages.length, '프로젝트 진단', parsed.filter((p) => p.stalled).length, '눌러서 연 것', parsed.filter((p) => p.opened.length === 1).length, '강조 막대가 있는 화면은 html 비교로');
  const odd: [string, object][] = [
    ['모르는 종류', { kind: 'newKind', severity: 'warning', params: { delta: 1 } }],
    ['값이 빠짐', { kind: 'weakWeekday', severity: 'warning', params: { weekday: 1, rate: 0.5 } }],
    ['프로젝트 id가 빠짐', { kind: 'stalledProject', severity: 'warning', params: { name: 'n', rate: 0.1 } }],
    ['모르는 시간대', { kind: 'weakTime', severity: 'warning', params: { bucket: 'noon', rate: 0.1, overallRate: 0.5, bestBucket: 'noon' } }],
  ];
  for (const [name, insight] of odd) {
    let text: unknown;
    try {
      text = describeInsight(dictionary, insight as never) ?? '값 없음(undefined)';
    } catch (error) {
      text = String(error);
    }
    console.log('어긋난 답 |', name, '|', JSON.stringify(text));
    let screen: string;
    try {
      const base = read(`${source}.full`).find((d) => d.insufficient === false);
      const { container } = render(
        <I18nProvider value={{ locale: 'ko', dictionary }}>
          <InsightsView status="success" data={{ ...base, insights: [insight as never] }} period={28} onPeriodChange={none} onRetry={none} onMoveToToday={none} onComplete={none} pendingTaskIds={new Set<string>()} onOpenTask={none} onOpenProject={none} />
        </I18nProvider>,
      );
      screen = `그려짐 ${container.querySelector('li')?.textContent}`;
    } catch (error) {
      screen = `화면 오류 ${String(error)}`;
    }
    cleanup();
    console.log('어긋난 화면 |', name, '|', screen);
  }
});
