import { appendFileSync } from 'node:fs';
import type { Task } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
it('액션이 끝날 때의 차례', async () => {
  vi.useFakeTimers();
  for (const open of [true, false]) for (const how of ['옮기기', '없는 업무 옮기기', '실패']) for (const gcTime of [0, 60_000]) {
    const { transport } = createOnlineOnlyTransport(); const far: Task = { ...task, id: 'far', date: '2026-01-01' };
    transport.snapshot = async (s) => ({ tasks: [task].filter((t) => matchesScope(t, s)), projects: [project], cursor: 1 });
    transport.update = async ({ id, patch }) => { if (how === '실패') throw new Error('x'); return { task: { ...(id === 'far' ? far : task), ...patch, version: 2 } }; };
    const data = createTaskServerCache('u1', transport, { realtime: false, gcTime });
    const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const; await data.preload(week); const view = open ? data.taskView(week).subscribeChanges(() => {}) : undefined; await vi.advanceTimersByTimeAsync(5);
    const log: string[] = []; const t = data.tasks as unknown as { on(e: string, f: (x: { subscriberCount: number; previousSubscriberCount: number }) => void): void; status: string };
    t.on('subscribers:change', (e) => log.push(`구독 ${e.previousSubscriberCount}→${e.subscriberCount}(행 ${[...data.tasks.values()].map((r) => `${r.id}@${r.date.slice(5)}`)})`));
    const seen = open ? data.taskView(week).subscribeChanges((c) => log.push(`화면 ${c.map((x) => `${x.type} ${x.key}`)}`)) : undefined;
    const p = how === '없는 업무 옮기기' ? data.commands.moveTaskToDate({ taskId: 'far', date: '2026-02-02', task: far }) : data.commands.moveTaskToDate({ taskId: 't1', date: '2026-03-03' });
    await p.then(() => log.push('끝'), () => log.push('실패로 끝')); await vi.advanceTimersByTimeAsync(1); log.push(`1ms 뒤 행 ${[...data.tasks.values()].map((r) => r.id)} ${t.status}`);
    out(`${open ? '화면 있음' : '화면 없음'} ${how} gc ${gcTime}: ${log.join(' | ')}`); view?.unsubscribe(); seen?.unsubscribe(); await data.dispose();
  }
});
