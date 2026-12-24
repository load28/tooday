import { appendFileSync } from 'node:fs';
import type { Task } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
it('보통 저장의 비용', async () => {
  for (const n of [50, 300, 1000, 5000]) {
    const rows = new Map<string, Task>(Array.from({ length: n }, (_, i) => [`m${i}`, { ...task, id: `m${i}`, date: `2026-09-${14 + (i % 7)}` }]));
    const { transport } = createOnlineOnlyTransport(); let hang: (() => void) | undefined; let stuck = false;
    transport.snapshot = async (s) => ({ tasks: [...rows.values()].filter((t) => matchesScope(t, s)), projects: [project], cursor: 1 });
    transport.update = async ({ id, patch }) => { if (stuck) { stuck = false; await new Promise<void>((ok) => { hang = ok; }); } const t = { ...(rows.get(id) as Task), ...patch, version: (rows.get(id) as Task).version + 1 }; rows.set(id, t); return { task: t }; };
    const data = createTaskServerCache('u1', transport); await data.preload({ kind: 'range', from: '2026-09-14', to: '2026-09-20' });
    const leave = [data.taskView({ kind: 'range', from: '2026-09-14', to: '2026-09-20' }).subscribeChanges(() => {})];
    const time = async (k: number) => { const ms: number[] = []; for (let i = 0; i < k; i++) { const t0 = performance.now(); await data.commands.renameTask({ taskId: `m${i}`, title: `x${i}${performance.now()}` }); ms.push(performance.now() - t0); } ms.sort((a, b) => a - b); return `가운데 ${ms[k >> 1]?.toFixed(1)}ms 가장 긴 ${ms[k - 1]?.toFixed(1)}ms`; };
    await time(10); const plain = await time(30);
    stuck = true; const held = data.commands.renameTask({ taskId: 'm40', title: 'h' }); await vi.waitFor(() => { if (!hang) throw new Error('x'); });
    const during = await time(30); hang?.(); await held;
    out(`행 ${n}: 저장 하나 ${plain}, 멈춘 저장이 있을 때 다른 저장 ${during}`);
    for (const l of leave) l.unsubscribe(); await data.dispose();
  }
}, 120_000);
