// @vitest-environment jsdom
import { appendFileSync } from 'node:fs';
import { afterEach, it, vi } from 'vitest';
import { createOnlineOnlyTransport, project } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
const log = (s: string) => appendFileSync('/tmp/out.txt', `${s}\n`);
afterEach(() => void vi.useRealTimers());
const summary = { ...project, totalCount: 1, doneCount: 0 };
it('ssr', async () => {
  for (const visit of ['열지 않고', '열었다 떠나고', '계속 보고']) for (const minutes of [1, 4, 6, 9, 11, 60]) {
    vi.useFakeTimers();
    const { transport } = createOnlineOnlyTransport();
    const read = vi.spyOn(transport, 'summaries').mockResolvedValue({ projects: [summary] } as never);
    const data = createTaskServerCache('u1', transport, { realtime: false, initial: { userId: 'u1', cursor: 1, summaries: [summary], tasks: [], projects: [project], scopes: [] } });
    const go = async () => { const p = data.preloadSummaries(); await vi.advanceTimersByTimeAsync(0); await p; const s = data.summaryView().subscribeChanges(() => {}); await vi.advanceTimersByTimeAsync(0); return () => s.unsubscribe(); };
    const leave = visit === '열지 않고' ? undefined : await go();
    if (visit === '열었다 떠나고') leave?.();
    await vi.advanceTimersByTimeAsync(minutes * 60_000);
    await go();
    log(`ssr | ${visit} ${minutes}분 뒤 다시 열기: 집계 요청 ${read.mock.calls.length}, 행 ${data.summaryView().size}`);
    void data.dispose(); vi.useRealTimers();
  }
});
