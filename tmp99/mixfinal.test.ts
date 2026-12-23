import { appendFileSync } from 'node:fs';
import { QueryObserver } from '@tanstack/react-query';
import { AccountChangedError } from '@/entities/task/ports';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
const CHANGED = new AccountChangedError();
beforeEach(() => { vi.useFakeTimers(); }); afterEach(() => { vi.useRealTimers(); });
it.each([0, 1, 5])('읽는 중에 저장 %i번, 그 뒤 거절', async (during) => {
  const { transport } = createOnlineOnlyTransport(); let failure: unknown = null; const sent = { summaries: 0, insights: 0 };
  const answer = async (name: keyof typeof sent) => { sent[name]++; await new Promise((r) => setTimeout(r, 200)); if (failure) throw failure; return 0; };
  transport.summaries = async () => ({ projects: [{ ...project, totalCount: 9, doneCount: await answer('summaries') }] });
  transport.insights = async () => ({ ...EMPTY_INSIGHTS, summary: { ...EMPTY_INSIGHTS.summary, doneCount: await answer('insights') } });
  const data = createTaskServerCache('u1', transport, { realtime: false });
  void data.preload({ kind: 'projects' }); await vi.advanceTimersByTimeAsync(500);
  data.summaryView().subscribeChanges(() => {}); const o = new QueryObserver(data.insights.client, data.insights.options({ today: '2026-09-16', days: 7 })); o.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(500); sent.summaries = sent.insights = 0;
  const save = () => data.commands.setTaskStatus({ taskId: 't1', status: 'done', task });
  void save(); await vi.advanceTimersByTimeAsync(20); for (let i = 0; i < during; i++) { void save(); await vi.advanceTimersByTimeAsync(10); }
  failure = CHANGED; await vi.advanceTimersByTimeAsync(10 * 60_000);
  appendFileSync('/tmp/mix.txt', `읽는 중 저장 ${during}번 뒤 거절: 거절된 읽기 프로젝트 ${sent.summaries}, 인사이트 ${sent.insights}; 인사이트 상태 ${o.getCurrentResult().status}, 값 ${o.getCurrentResult().data ? '있음' : '없음'}, 프로젝트 행 ${[...data.summaryView().values()].length}\n`);
  await data.dispose();
});
