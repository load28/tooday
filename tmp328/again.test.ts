import { appendFileSync } from 'node:fs';
import type { TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
it('다시 엶', async () => {
  vi.useFakeTimers(); process.on('unhandledRejection', () => {});
  for (const left of [50, 100, 500, 3000]) {
    const { transport } = createOnlineOnlyTransport(); const t0 = Date.now(); const log: string[] = []; let failed = false;
    transport.snapshot = async (scope) => { const at = Date.now() - t0; log.push(`${scope.kind}@${at}`); const fail = scope.kind === 'projects' && !failed; if (fail) failed = true; await new Promise((r) => setTimeout(r, scope.kind === 'range' ? 200 + left : 100)); if (fail) throw new Error('503'); return { tasks: scope.kind === 'projects' ? [] : [task], projects: [project], cursor: 1 }; };
    const d = createTaskServerCache('u1', transport); void d.preload(week).catch(() => {}); await vi.advanceTimersByTimeAsync(0);
    void d.preload({ kind: 'projects' }).catch(() => {}); await vi.advanceTimersByTimeAsync(200);
    let done = -1; void d.preload(week).then(() => { done = Date.now() - t0 - 200; }, () => { done = -2; }); await vi.advanceTimersByTimeAsync(10_000);
    appendFileSync('/tmp/out.txt', `범위의 답이 ${left}ms 남았을 때 오늘을 다시 엶: ${done}ms 뒤 열림, 요청 ${log.join(' ')}\n`); await d.dispose();
  }
});
