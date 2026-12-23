import { appendFileSync } from 'node:fs';
import type { Project, Task, TaskChange, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/w', `${l}\n`);
const W = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const base: Task = { id: 't1', projectId: null, title: 'x', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const projects: Project[] = [];
/** 저장이 다시 맞춘 스냅샷 뒤에 커밋되고, 답이 온 순간부터 outage 동안 읽기가 모두 실패한다. 답 뒤 옛 값이 보인 시간(ms) */
async function run(outage: number) {
  let row = base; let seq = 5; let pruned = 0; let failing = false; let signal: (() => void) | undefined;
  const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
  const read = async <T,>(f: () => T) => { await wait(10); if (failing) throw new Error('503'); const v = f(); await wait(10); return v; };
  let commit!: () => void; const gate = new Promise<void>((ok) => { commit = ok; });
  const transport: TaskTransport = {
    snapshot: (scope) => read(() => ({ tasks: [row].filter((t) => matchesScope(t, scope)), projects, cursor: seq })),
    changes: ({ cursor }) => read(() => (cursor < pruned ? null : { tasks: seq > cursor && row.version > 1 ? [{ ...row, syncSeq: seq, deleted: false } as TaskChange] : [], projects: [], cursor: seq, hasMore: false })).then((v) => { if (v) return v; throw new SyncCursorExpiredError(); }),
    update: async ({ patch }) => { await gate; row = { ...row, ...patch, version: 2 }; seq += 1; signal?.(); await wait(5); failing = outage > 0; if (failing) setTimeout(() => { failing = false; }, outage); return { task: row }; },
    create: async () => { throw new Error('no'); }, remove: async (id) => ({ id }), createProject: async () => { throw new Error('no'); },
    subscribe: (cb) => { signal = cb; return () => {}; },
    summaries: async () => ({ projects: [] }), insights: async () => EMPTY_INSIGHTS,
  };
  const data = createTaskServerCache('u1', transport);
  const opening = data.preload(W); await vi.advanceTimersByTimeAsync(500); await opening;
  const sub = data.taskView(W).subscribeChanges(() => {});
  let done = 0; const now = () => Date.now();
  const saving = data.commands.setTaskStatus({ taskId: 't1', status: 'done' }).then(() => { done = now(); });
  await vi.advanceTimersByTimeAsync(5);
  pruned = 8; seq = 9; signal?.();
  await vi.advanceTimersByTimeAsync(300);
  commit();
  let old = 0; let back = 0;
  for (let i = 0; i < 80_000 && !(done && back); i++) { await vi.advanceTimersByTimeAsync(i < 2000 ? 1 : 20); const s = data.taskView(W).get('t1')?.status; if (done && s === 'done') back = now(); else if (done && !old) old = now(); }
  await saving; sub.unsubscribe(); await data.dispose();
  return old ? back - done : 0;
}
it('회복', async () => {
  vi.useFakeTimers();
  for (const outage of [0, 200, 1000, 5000, 20_000, 60_000]) {
    const xs: number[] = [];
    for (let i = 0; i < 60; i++) xs.push(await run(outage));
    xs.sort((a, b) => a - b);
    out(`장애 ${outage}ms: 옛 값이 보인 순서 ${xs.filter((x) => x > 0).length}/60, 보인 시간 중간 ${xs[30]}ms, 가장 긴 것 ${xs.at(-1)}ms`);
  }
  expect(1).toBe(1);
}, 600_000);
