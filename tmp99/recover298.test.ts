import { focusManager, onlineManager, QueryObserver } from '@tanstack/react-query';
import { appendFileSync } from 'node:fs';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
const INPUT = { today: '2026-09-16', days: 7 } as const;
const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0.5); });
afterEach(() => { focusManager.setFocused(undefined); onlineManager.setOnline(true); vi.useRealTimers(); vi.restoreAllMocks(); });
const watchers = {
  프로젝트집계(data: TaskServerCache) { const v = data.summaryView(); const s = v.subscribeChanges(() => {}); return { show: () => `${v.status}/${[...v.values()][0]?.doneCount ?? '없음'}`, again: undefined as undefined | (() => void), leave: () => s.unsubscribe() }; },
  인사이트(data: TaskServerCache) { const o = new QueryObserver(data.insights.client, data.insights.options(INPUT)); const leave = o.subscribe(() => {}); return { show: () => `${o.getCurrentResult().status}/${o.getCurrentResult().data?.summary.doneCount ?? '없음'}`, again: () => void o.refetch(), leave }; },
};
const HOW = ['가만히 1분', '창을 가렸다 봄', '연결이 끊겼다 이어짐', '다음 저장', '화면을 떠났다 옴', '다시 시도 누름', '화면에 다시 들어옴', '두 번 다시 들어옴', '6분 떠났다 다시 들어옴', '새로 고침'] as const;
for (const [name, watch] of Object.entries(watchers)) for (const saves of [1, 0]) for (const how of HOW) {
  it(`${name} ${saves} ${how}`, async () => {
    const { transport } = createOnlineOnlyTransport();
    const server = { ok: true, done: 0 }; let sent = 0;
    const read = async (signal: AbortSignal) => { sent++; const ok = server.ok; const seen = server.done; await new Promise<void>((r, j) => { setTimeout(r, ok ? 1000 : 0); signal.addEventListener('abort', () => j(signal.reason)); }); if (!ok) throw new Error('503'); return seen; };
    transport.summaries = async (signal) => ({ projects: [{ ...project, totalCount: 9, doneCount: await read(signal) }] });
    transport.insights = async (_i, signal) => ({ ...EMPTY_INSIGHTS, summary: { ...EMPTY_INSIGHTS.summary, doneCount: await read(signal) } });
    let data = createTaskServerCache('u1', transport, { realtime: false }); let note = '';
    const enter = async () => { let r = '응답 없음'; void data.preloadSummaries().then(() => { r = '열림'; }, (e: Error) => { r = `거절 ${e.name}`; }); await go(3000); note += ` [로더 ${r}]`; };
    void data.preload({ kind: 'projects' }); await go(0);
    if (!saves) server.ok = false;
    let shown = watch(data); await go(200);
    const save = async () => { server.done++; await Promise.all([data.commands.setTaskStatus({ taskId: 't1', status: 'done', task }), go(0)]); await go(0); };
    if (saves) await save();
    await go(500); server.ok = false; await go(3000);
    const broken = shown.show(); server.ok = true;
    if (how === '창을 가렸다 봄') { focusManager.setFocused(false); await go(1000); focusManager.setFocused(true); }
    if (how === '연결이 끊겼다 이어짐') { onlineManager.setOnline(false); await go(1000); onlineManager.setOnline(true); }
    if (how === '다음 저장') await save();
    if (how === '화면을 떠났다 옴') { shown.leave(); await go(1000); shown = watch(data); }
    if (how === '다시 시도 누름') shown.again?.();
    if (/다시 들어옴/.test(how) && name === '프로젝트집계') { shown.leave(); await go(how.startsWith('6분') ? 6 * 60_000 : 1000); for (let i = 0; i < (how.startsWith('두') ? 2 : 1); i++) await enter(); try { shown = watch(data); } catch (e) { note += ` [구독 ${(e as Error).name}]`; } }
    if (how === '새로 고침') { await data.dispose(); data = createTaskServerCache('u1', transport, { realtime: false }); void data.preload({ kind: 'projects' }); await go(0); shown = watch(data); }
    await go(how === '가만히 1분' ? 60_000 : 5000);
    appendFileSync('/tmp/recover.txt', `${name} | ${saves ? '읽는 중 저장, 0.5초 뒤 503' : '처음부터 503'} | 3초 뒤 ${broken} | ${how}: ${shown.show()} (서버 ${server.done}) 요청 ${sent}${note}\n`);
    await data.dispose();
  });
}
