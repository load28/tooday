import { appendFileSync } from 'node:fs';
import type { Task, TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope, scopeKey } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const boards = Array.from({ length: 6 }, (_, i) => ({ kind: 'project', projectId: `b${i}` }) as const);
for (const failed of [1, 5]) for (const slow of [0, 200, 10_000]) for (const every of [100, 1000]) for (const heals of [false, true])
  it(`실패 화면 ${failed} 답 ${slow} 간격 ${every} 회복 ${heals}`, async () => {
    vi.useFakeTimers();
    const { transport } = createOnlineOnlyTransport();
    let seq = 1, sick = true, asks = 0, most = 0, deltas = 0; let signal = () => {}; const now = new Map<string, number>(); let mostSame = 0;
    const extra: Task[] = boards.map((b, i) => ({ ...task, id: `x${i}`, projectId: b.projectId, date: '2026-01-01' }));
    transport.snapshot = async (s: TaskScope) => {
      const mine = [task, { ...task, id: 't2' }, ...extra].filter((t) => matchesScope(t, s));
      if (s.kind !== 'project') return { tasks: mine, projects: [project], cursor: seq };
      asks++; const k = scopeKey(s); now.set(k, (now.get(k) ?? 0) + 1); mostSame = Math.max(mostSame, now.get(k) ?? 0); most = Math.max(most, [...now.values()].reduce((a, b) => a + b, 0));
      if (slow) await new Promise((ok) => setTimeout(ok, slow));
      now.set(k, (now.get(k) ?? 1) - 1);
      if (sick) throw new Error('503');
      return { tasks: mine, projects: [project], cursor: seq };
    };
    transport.update = () => new Promise((_, no) => { setTimeout(() => no(new Error('timeout')), 30_000); });
    transport.changes = async ({ cursor }) => { deltas++; return { tasks: cursor < seq ? [{ ...task, id: 't2', title: `v${seq}`, version: seq, syncSeq: seq, deleted: false }] : [], projects: [], cursor: seq, hasMore: false }; };
    transport.subscribe = (cb) => { signal = cb; return () => {}; };
    const data = createTaskServerCache('u1', transport);
    await data.preload(week); const w = data.taskView(week).subscribeChanges(() => {});
    for (const b of boards.slice(0, failed)) { const p = data.preload(b).catch(() => {}); await vi.advanceTimersByTimeAsync(slow + 10); await p; }
    const base = asks; most = mostSame = 0; deltas = 0;
    const saving = data.commands.setTaskStatus({ taskId: 't1', status: 'done' }).catch(() => {});
    let healedAt = 0;
    for (let t = 0; t < 30_000; t += every) { if (heals && t >= 15_000 && sick) { sick = false; healedAt = asks - base; } seq++; signal(); await vi.advanceTimersByTimeAsync(every); }
    await saving; await vi.advanceTimersByTimeAsync(slow + 100); const during = asks - base; const d = deltas;
    for (let i = 0; i < 20; i++) { seq++; signal(); await vi.advanceTimersByTimeAsync(every); }
    await vi.advanceTimersByTimeAsync(60_000);
    out(`실패 화면 ${failed}, 답 ${slow}ms, 변경 ${every}ms마다, 회복 ${heals}: 멈춘 30초 동안 스냅샷 ${during} (델타 ${d})${heals ? `, 회복 뒤 ${during - healedAt}` : ''}, 함께 최대 ${most}, 같은 범위 함께 ${mostSame} | 끝난 뒤 20번 변경에 ${asks - base - during} | 화면 상태 ${boards.slice(0, failed).map((b) => data.taskView(b).status)} 주 ${data.taskView(week).status}`);
    w.unsubscribe(); await data.dispose();
  });
