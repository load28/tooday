// @vitest-environment jsdom
import { appendFileSync } from 'node:fs';
import { focusManager } from '@tanstack/react-query';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
const log = (s: string) => appendFileSync('/tmp/out.txt', `${s}\n`);
const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const summary = { ...project, totalCount: 1, doneCount: 0 };
it('서버가 그린 뒤 떠났다 장애 중에 돌아온다', async () => {
  for (const visit of ['열지 않고', '열었다 떠나고']) for (const finish of [false, true]) for (const minutes of [1, 6, 11, 60]) {
    vi.useFakeTimers();
    const { transport } = createOnlineOnlyTransport();
    let down = false; let done = 0; let sent = 0;
    const gate = <T,>(make: () => T) => async () => { sent++; if (down) throw new Error('503'); return make(); };
    transport.snapshot = gate(() => ({ tasks: [task], projects: [project], cursor: 1 }));
    transport.changes = gate(() => ({ tasks: [], projects: [], cursor: 1, hasMore: false }));
    transport.summaries = gate(() => ({ projects: [{ ...summary, doneCount: done }] }));
    const data = createTaskServerCache('u1', transport, { realtime: false, initial: { userId: 'u1', cursor: 1, summaries: [summary], tasks: [task], projects: [project], scopes: [{ kind: 'task', id: task.id }] } });
    const open = async () => { let r = '응답 없음'; void data.preloadSummaries().then(() => { r = '열림'; }, () => { r = '거절'; }); await go(50); if (r !== '열림') return { r, leave: () => {} }; const s = data.summaryView().subscribeChanges(() => {}); await go(50); return { r: `열림(완료 ${data.summaryView().toArray[0]?.doneCount})`, leave: () => s.unsubscribe() }; };
    if (visit !== '열지 않고') (await open()).leave();
    if (finish) { void data.commands.setTaskStatus({ taskId: task.id, status: 'done', task }).catch(() => {}); done = 1; await go(50); }
    await go(minutes * 60_000);
    down = true; const first = await open(); first.leave();
    down = false; const before = sent; await go(1000); const idle = sent - before;
    const again = await open(); again.leave();
    log(`ssrdown | ${visit} ${finish ? '업무 하나 끝내고' : '바뀐 것 없이'} ${minutes}분, 장애 중 ${first.r} → 살아난 뒤 ${again.r} (맞는 값 ${done}), 그사이 저절로 ${idle}`);
    void data.dispose(); vi.useRealTimers(); focusManager.setFocused(undefined);
  }
}, 60_000);
