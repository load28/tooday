import { appendFileSync } from 'node:fs';
import type { Task, TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
type Case = { name: string; failedScreens: number; failAfter: number; every: number; changes: number; how: 'remote' | 'mine'; saves: 'stuck' | 'fail' | 'fine'; heal?: number };
const base = { failedScreens: 1, failAfter: 0, every: 1000, changes: 10, how: 'remote', saves: 'stuck' } as const;
const cases: Case[] = [
  { ...base, name: '읽기 바로 503, 화면 1' }, { ...base, name: '읽기 바로 503, 화면 5', failedScreens: 5 },
  { ...base, name: '읽기 10초 뒤 503, 화면 1', failAfter: 10_000, changes: 28 }, { ...base, name: '읽기 10초 뒤 503, 화면 5', failAfter: 10_000, changes: 28, failedScreens: 5 },
  { ...base, name: '읽기 30초 상한, 화면 5', failAfter: 30_000, changes: 28, failedScreens: 5 },
  { ...base, name: '0.1초마다 변경 200번, 바로 503, 화면 1', every: 100, changes: 200 }, { ...base, name: '0.1초마다 변경 200번, 0.3초 뒤 503, 화면 1', every: 100, changes: 200, failAfter: 300 },
  { ...base, name: '내 저장 10번, 화면 1', how: 'mine' },
  { ...base, name: '서버 전체가 실패(저장도 실패), 화면 5', how: 'mine', saves: 'fail', failedScreens: 5 },
  { ...base, name: '멈춘 저장 없음, 화면 5', saves: 'fine', failedScreens: 5 },
  { ...base, name: '읽기가 3초 뒤 살아남, 화면 5', failedScreens: 5, heal: 3000 },
];
it('실패한 화면', async () => {
  vi.useFakeTimers();
  for (const c of cases) {
    const { transport } = createOnlineOnlyTransport();
    const rows = new Map<string, Task>([task, ...Array.from({ length: 6 }, (_, i) => ({ ...task, id: `r${i}` })), ...Array.from({ length: 5 }, (_, i) => ({ ...task, id: `far${i}`, date: '2026-01-01', projectId: null }))].map((t) => [t.id, t]));
    let seq = 1, asked = 0, now = 0, most = 0; const log: (Task & { syncSeq: number; deleted: boolean })[] = []; let signal = () => {}; let down = true; const seen: string[] = [];
    transport.snapshot = async (s) => {
      if (s.kind === 'task') { asked++; now++; most = Math.max(most, now); seen.push(scopeKey(s)); if (down) { if (c.failAfter) await new Promise((r) => setTimeout(r, c.failAfter)); now--; throw new Error('503'); } now--; }
      return { tasks: [...rows.values()].filter((t) => matchesScope(t, s)), projects: [project], cursor: seq };
    };
    transport.changes = async ({ cursor }) => ({ tasks: log.filter((r) => r.syncSeq > cursor), projects: [], cursor: seq, hasMore: false });
    transport.subscribe = (cb) => { signal = cb; return () => {}; };
    transport.update = ({ id, patch }) => { if (c.saves === 'stuck' && id === 't1') return new Promise((_, no) => { setTimeout(() => no(new Error('30초')), 30_000); }); if (c.saves === 'fail') return Promise.reject(new Error('503')); const t = { ...(rows.get(id) as Task), ...patch, version: (rows.get(id) as Task).version + 1 }; rows.set(id, t); return Promise.resolve({ task: t }); };
    const data = createTaskServerCache('u1', transport); await data.preload(week); data.taskView(week).subscribeChanges(() => {});
    const screens = Array.from({ length: c.failedScreens }, (_, i) => ({ kind: 'task', id: `far${i}` }) as const);
    for (const s of screens) void data.preload(s).catch(() => {}); await vi.advanceTimersByTimeAsync(c.failAfter + 100);
    if (c.saves === 'stuck') void data.commands.setTaskStatus({ taskId: 't1', status: 'done' }).catch(() => {}); await vi.advanceTimersByTimeAsync(10); asked = 0; most = now;
    for (let i = 0; i < c.changes; i++) {
      if (c.heal && i * c.every >= c.heal) down = false; const id = `r${i % 6}`;
      if (c.how === 'mine') void data.commands.renameTask({ taskId: id, title: `t${i}` }).catch(() => {});
      else { const t = { ...(rows.get(id) as Task), title: `t${i}`, version: (rows.get(id) as Task).version + 1 }; rows.set(id, t); log.push({ ...t, syncSeq: ++seq, deleted: false }); signal(); }
      await vi.advanceTimersByTimeAsync(c.every);
    }
    const during = asked; await vi.advanceTimersByTimeAsync(70_000); const after = asked - during;
    asked = 0; down = false; let opened = 0; for (const s of screens) await Promise.race([data.preload(s).then(() => { opened += data.taskView(s).size; }), vi.advanceTimersByTimeAsync(2000)]);
    out(`${c.name}: 변경 ${c.changes}번에 요청 ${during} (끝난 뒤 70초 ${after}), 함께 ${most} | 다시 열기 ${opened}/${screens.length}, 요청 ${asked}`);
    await data.dispose();
  }
}, 60_000);
