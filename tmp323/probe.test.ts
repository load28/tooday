import { appendFileSync } from 'node:fs';
import type { Project, Task, TaskChange, TaskRangeResponse, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/pr.txt', `${l}\n`);
const W = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const base: Task = { id: 't1', projectId: 'p1', title: 'x', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const projects: Project[] = [{ id: 'p1', name: 'A', color: 'blue' }];
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
function make(initial: Task[]) {
  const rows = new Map<string, TaskChange>(initial.map((t, i) => [t.id, { ...t, syncSeq: i + 1, deleted: false }]));
  const s = { seq: 10, expire: 0, snapDown: 0, snaps: [] as string[], deltas: 0, gate: undefined as Promise<void> | undefined, lose: '' };
  const plain = ({ syncSeq: _s, deleted: _d, ...t }: TaskChange): Task => t;
  const transport: TaskTransport = {
    snapshot: async (scope, signal): Promise<TaskRangeResponse> => { s.snaps.push(scope.kind); if (s.snapDown > 0) { s.snapDown -= 1; throw new Error('503'); } if (signal.aborted) throw signal.reason; return { tasks: [...rows.values()].filter((r) => !r.deleted && matchesScope(r, scope)).map(plain), projects, cursor: s.seq }; },
    changes: async ({ cursor }) => { s.deltas += 1; if (s.expire > 0) { s.expire -= 1; throw new SyncCursorExpiredError(); } return { tasks: [...rows.values()].filter((r) => r.syncSeq > cursor), projects: [], cursor: s.seq, hasMore: false }; },
    update: async ({ id, patch }) => {
      const row = rows.get(id);
      const failed = s.lose || (!row || row.deleted ? 'TASK_NOT_FOUND' : '');
      let task: Task | undefined;
      if (!failed && row) { const next = { ...row, ...patch, version: row.version + 1, syncSeq: ++s.seq }; rows.set(id, next); task = plain(next); }
      await s.gate;
      if (failed || !task) throw new Error(failed);
      return { task };
    },
    create: async () => { throw new Error('no'); }, remove: async (id) => ({ id }), createProject: async () => { throw new Error('no'); },
    subscribe: () => () => {}, summaries: async () => ({ projects: [] }), insights: async () => EMPTY_INSIGHTS,
  };
  const data = createTaskServerCache('u1', transport, { realtime: false });
  const shown = () => [...data.taskView(W).values()].map((t) => `${t.id}:${t.status}:${t.title}:v${t.version}`).join() || '-';
  return { rows, s, data, shown };
}
function deferred() { let go!: () => void; const p = new Promise<void>((ok) => { go = ok; }); return { p, go }; }

it('probe', async () => {
  vi.useFakeTimers();
  const rejected: string[] = [];
  process.on('unhandledRejection', (e) => rejected.push(String(e)));
  // 1. 다시 맞추는 사이 범위 밖으로 옮긴 저장이 끝난 뒤 원본에 무엇이 남나
  {
    const x = make([base]);
    await x.data.preload(W); const sub = x.data.taskView(W).subscribeChanges(() => {});
    const g = deferred(); x.s.gate = g.p;
    const saving = x.data.commands.moveTaskToDate({ taskId: 't1', date: '2026-12-01' });
    await tick(); x.s.expire = 1; const p = x.data.pull(); await tick();
    g.go(); await saving; await p; await tick(); await tick(100);
    out(`P1 범위 밖으로 옮긴 저장 뒤(다시 맞춤 있음): 원본=${[...x.data.tasks.keys()]} 화면=${x.shown()} snaps=${x.s.snaps}`);
    await tick(10 * 60_000); out(`P1 10분 뒤: 원본=${[...x.data.tasks.keys()]}`);
    sub.unsubscribe(); await x.data.dispose();
  }
  {
    const x = make([base]);
    await x.data.preload(W); const sub = x.data.taskView(W).subscribeChanges(() => {});
    await x.data.commands.moveTaskToDate({ taskId: 't1', date: '2026-12-01' }); await tick();
    out(`P1 같은 저장(다시 맞춤 없음): 원본=${[...x.data.tasks.keys()]}`);
    sub.unsubscribe(); await x.data.dispose();
  }
  // 2. 다시 읽기가 오래 실패: 요청 수와 화면
  {
    const x = make([base]);
    await x.data.preload(W); const sub = x.data.taskView(W).subscribeChanges(() => {});
    const g = deferred(); x.s.gate = g.p;
    const saving = x.data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await tick(); x.s.expire = 1; const p = x.data.pull(); await tick();
    x.s.snapDown = 20; const from = [x.s.snaps.length, x.s.deltas] as const;
    g.go(); await saving; await p.catch(() => {}); 
    for (const t of [0, 10_000, 60_000, 300_000]) { await tick(t); out(`P2 +${t}ms 다시 읽기 ${x.s.snaps.length - from[0]}번 델타 ${x.s.deltas - from[1]}번 화면=${x.shown()} 오류=${x.data.syncError.get()}`); }
    sub.unsubscribe(); await x.data.dispose(); const n = x.s.snaps.length + x.s.deltas; await tick(120_000);
    out(`P2 세션 끝난 뒤 요청 ${x.s.snaps.length + x.s.deltas - n}번`);
  }
  // 3. 화면을 모두 떠나 원본이 정리된 뒤: 저장이 도는 동안과 다시 읽기를 기다리는 동안
  {
    const x = make([base]);
    await x.data.preload(W); const sub = x.data.taskView(W).subscribeChanges(() => {});
    const g = deferred(); x.s.gate = g.p;
    const saving = x.data.commands.setTaskStatus({ taskId: 't1', status: 'done' });
    await tick(); x.s.expire = 1; const p = x.data.pull(); await tick();
    x.s.snapDown = 1e6; g.go(); await saving; await p.catch(() => {}); await tick();
    sub.unsubscribe(); await tick(12 * 60_000);
    const n = x.s.snaps.length + x.s.deltas; await tick(10 * 60_000);
    out(`P3 화면을 떠나고 12분: 상태=${x.data.tasks.status} 그 뒤 10분 요청 ${x.s.snaps.length + x.s.deltas - n}번`);
    x.s.snapDown = 0; x.rows.set('t1', { ...(x.rows.get('t1') as TaskChange), title: 'y', version: 3, syncSeq: ++x.s.seq });
    await x.data.preload(W); await tick(100); await x.data.pull(); out(`P3 다시 열기: 화면=${x.shown()} 원본=${[...x.data.tasks.keys()]} snaps=${x.s.snaps.slice(-4)}`);
    await x.data.dispose();
  }
  // 4. 저장이 실패할 때 화면(넘긴 업무). 원본에 있음 / 델타가 아직 안 옴 / 범위 밖 / 지워짐 × 503 / 404
  for (const [name, setup] of Object.entries({
    '원본에 있음': () => make([base]),
    '새로 생겨 델타 전': () => make([]),
    '화면 밖에 있음': () => make([{ ...base, date: '2026-08-01' }]),
    '지워짐': () => make([]),
  })) {
    const x = setup();
    await x.data.preload(W); const sub = x.data.taskView(W).subscribeChanges(() => {});
    const row = name === '화면 밖에 있음' ? { ...base, date: '2026-08-01' } : base;
    if (name === '새로 생겨 델타 전') x.rows.set('t1', { ...base, syncSeq: ++x.s.seq, deleted: false });
    const g = deferred(); x.s.gate = g.p; x.s.lose = name === '지워짐' ? '' : '503';
    const steps = [x.shown()];
    const saving = x.data.commands.moveTaskToDate({ taskId: 't1', date: '2026-09-17', task: row }).then(() => '성공', (e: Error) => e.message);
    await tick(); steps.push(x.shown()); g.go(); const result = await saving; await tick(); steps.push(x.shown());
    await x.data.pull(); steps.push(x.shown());
    out(`P4 ${name}: 전 ${steps[0]} | 저장 중 ${steps[1]} | ${result} 뒤 ${steps[2]} | 델타 뒤 ${steps[3]} 원본=${[...x.data.tasks.keys()]}`);
    sub.unsubscribe(); await x.data.dispose();
  }
  out(`처리 안 된 거절 ${rejected.length} ${rejected.slice(0, 3)}`);
  expect(1).toBe(1);
}, 300_000);
