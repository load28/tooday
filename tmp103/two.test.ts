import { appendFileSync } from 'node:fs';
import type { Task } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
it('둘', async () => {
  vi.useFakeTimers();
  for (const other of ['t2', 't1']) for (const end of ['성공', '실패']) {
    const { transport } = createOnlineOnlyTransport();
    const rows = [task, { ...task, id: 't2', title: '둘' }];
    const holds: { id: string; ok(): void; no(): void }[] = []; const version = new Map<string, number>();
    transport.snapshot = async () => ({ tasks: rows, projects: [project], cursor: 1 });
    transport.update = ({ id, patch }) => new Promise((ok, no) => holds.push({ id, ok: () => { const v = (version.get(id) ?? 1) + 1; version.set(id, v); const i = rows.findIndex((r) => r.id === id); rows[i] = { ...(rows[i] as Task), date: '2026-09-17', ...patch, version: v }; ok({ task: rows[i] as Task }); }, no: () => no(new Error('x')) }));
    const data = createTaskServerCache('u1', transport, { realtime: false });
    await data.preload(week); const view = data.taskView(week); const log: string[] = [];
    const show = () => [...view.values()].map((t) => `${t.id}:${t.title}:${t.status}:${t.date.slice(8)}:v${t.version}`).join(' ');
    view.subscribeChanges(() => log.push(show()));
    const first = data.commands.setTaskStatus({ taskId: 't1', status: 'done' }).then(() => '저장됨', () => '실패');
    const second = data.commands.renameTask({ taskId: other, title: '고침' }).then(() => '저장됨', () => '실패');
    await vi.advanceTimersByTimeAsync(10); log.length = 0;
    holds[0]?.ok(); await vi.advanceTimersByTimeAsync(10);
    const firstEnd = await Promise.race([first, vi.advanceTimersByTimeAsync(5000).then(() => '아직')]);
    const mid = show(); const seen = [...log]; log.length = 0;
    if (end === '성공') holds[1]?.ok(); else holds[1]?.no();
    await second; await vi.advanceTimersByTimeAsync(100);
    out(`둘째는 ${other}, ${end}: 첫째 ${firstEnd} | 둘째가 멈춘 동안 ${mid} | 지나감 ${seen.join(' → ')} | 끝 ${show()} | 지나감 ${log.join(' → ')}`);
    await data.dispose();
  }
});
