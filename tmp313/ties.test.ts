import { appendFileSync } from 'node:fs';
import type { Task } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
let s = 7; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
it('같은 시각의 순서', async () => {
  vi.useFakeTimers();
  const tally: Record<string, [number, number]> = {}; let sorted = 0, all = 0; const notes: string[] = [];
  for (let n = 0; n < 150; n++) {
    const { transport } = createOnlineOnlyTransport();
    const ids = Array.from({ length: 5 }, () => Math.floor(rnd() * 1e9).toString(36));
    let rows: Task[] = ids.map((id) => ({ ...task, id })); const holds: ((ok: boolean) => void)[] = []; let hold = true;
    let delta: Task[] = []; let cursor = 1;
    transport.snapshot = async () => ({ tasks: rows, projects: [project], cursor });
    transport.update = ({ id, patch }) => new Promise((ok, no) => { const go = (good: boolean) => { if (!good) return no(new Error('x')); rows = rows.map((r) => (r.id === id ? { ...r, ...patch, version: r.version + 1 } : r)); ok({ task: rows.find((r) => r.id === id) as Task }); }; if (hold) holds.push(go); else go(true); });
    transport.create = async (i) => { const t = { ...task, ...i, version: 1 }; rows = [...rows, t]; return { task: t }; };
    transport.changes = async () => ({ tasks: delta.map((t) => ({ ...t, syncSeq: ++cursor, deleted: false })), projects: [], cursor, hasMore: false });
    const data = createTaskServerCache('u1', transport, { realtime: false });
    await data.preload(week); const view = data.taskView(week); view.subscribeChanges(() => {});
    const order = () => [...view.values()].map((t) => t.id);
    let last = order();
    const step = async (name: string, act: () => Promise<unknown> | void) => {
      await act(); await vi.advanceTimersByTimeAsync(20); const now = order(); const common = now.filter((id) => last.includes(id)); const before = last.filter((id) => now.includes(id));
      const moved = common.join() !== before.join(); const t = (tally[name] ??= [0, 0]); t[0]++; if (moved) { t[1]++; if (notes.length < 3) notes.push(`${name}: ${before} => ${common}`); }
      all++; if (now.join() === [...now].sort().join()) sorted++; last = now;
    };
    const pick = () => ids[Math.floor(rnd() * 5)] as string;
    hold = false; await step('보통 저장', () => data.commands.setTaskStatus({ taskId: pick(), status: 'done' }));
    hold = true; const stuck = pick(); void data.commands.setTaskStatus({ taskId: stuck, status: 'doing' }).catch(() => {});
    await step('멈춘 저장 누름', () => {}); if (holds.length !== 1) throw new Error('안 멈춤');
    await step('멈춘 동안 다른 기기', () => { const id = ids.find((x) => x !== stuck) as string; rows = rows.map((r) => (r.id === id ? { ...r, title: '바뀜', version: r.version + 1 } : r)); delta = rows.filter((r) => r.id === id); void data.pull().catch(() => {}); });
    await step('멈춘 동안 만들기', () => { void data.commands.createTask({ id: `0${n}`, title: '새', projectId: null, date: task.date, startAt: task.startAt, durationMin: 30 }).catch(() => {}); });
    await step(n % 2 ? '풀림(성공)' : '풀림(실패)', () => holds[0]?.(n % 2 === 1));
    await data.dispose();
  }
  out(`${JSON.stringify(tally)} id 순서대로 ${sorted}/${all} ${notes.join(' ; ')}`);
});
