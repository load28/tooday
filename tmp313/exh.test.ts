import { appendFileSync } from 'node:fs';
import type { Task, TaskChange, TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { SyncCursorExpiredError } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const board = { kind: 'project', projectId: 'p1' } as const satisfies TaskScope;
const EVENTS = ['열기', '같은 업무 고침', '같은 업무 옮김', '같은 업무 지움', '옆 업무 고침', '옆 업무 지움', '만료', '만들기', '답'] as const;
type Ev = (typeof EVENTS)[number];
async function run(seq: Ev[], ok: boolean) {
  const { transport } = createOnlineOnlyTransport();
  let seq_ = 2, pruned = 0; let signal = () => {}; let answer = (_: boolean) => {};
  const rows = new Map<string, TaskChange>([task, { ...task, id: 't2', title: '옆' }].map((t, i) => [t.id, { ...t, syncSeq: i + 1, deleted: false }]));
  const strip = ({ syncSeq: _s, deleted: _d, ...t }: TaskChange): Task => t;
  const live = () => [...rows.values()].filter((r) => !r.deleted);
  const write = (id: string, p: Partial<TaskChange>) => { const r = rows.get(id); if (!r || r.deleted) return false; rows.set(id, { ...r, ...p, version: r.version + 1, syncSeq: ++seq_ }); signal(); return true; };
  transport.snapshot = async (s) => structuredClone({ tasks: live().filter((t) => matchesScope(t, s)).map(strip), projects: [project], cursor: seq_ });
  transport.changes = async ({ cursor }) => { if (cursor < pruned) throw new SyncCursorExpiredError(); return structuredClone({ tasks: [...rows.values()].filter((r) => r.syncSeq > cursor), projects: [], cursor: seq_, hasMore: false }); };
  transport.update = ({ id, patch }) => new Promise((yes, no) => { answer = (good) => { if (!good || !write(id, patch)) no(new Error('x')); else yes({ task: strip(structuredClone(rows.get(id) as TaskChange)) }); }; });
  transport.create = async (i) => { const t = { ...task, ...i, version: 1 }; rows.set(i.id, { ...t, syncSeq: ++seq_, deleted: false }); signal(); return { task: t }; };
  transport.subscribe = (cb) => { signal = () => { void Promise.resolve().then(cb); }; return () => {}; };
  const data = createTaskServerCache('u1', transport);
  const sub = [data.taskView(week)]; await data.preload(week); const leave = [data.taskView(week).subscribeChanges(() => {})];
  const flush = () => vi.advanceTimersByTimeAsync(5);
  await flush();
  void data.commands.setTaskStatus({ taskId: 't1', status: 'done' }).catch(() => {}); await flush();
  let answered = false, late = 0, back = 0; const top = new Map<string, number>(); const notes: string[] = [];
  const text = (t: Task) => `${t.id}|${t.title}|${t.date}|${t.status}|${t.version}`;
  for (const e of seq) {
    if (e === '열기') { void data.preload(board).then(() => { leave.push(data.taskView(board).subscribeChanges(() => {})); sub.push(data.taskView(board)); }, () => {}); }
    if (e === '같은 업무 고침') write('t1', { title: '바뀜' });
    if (e === '같은 업무 옮김') write('t1', { date: '2026-08-01', projectId: 'p2' });
    if (e === '같은 업무 지움') write('t1', { deleted: true });
    if (e === '옆 업무 고침') write('t2', { title: '옆 바뀜' });
    if (e === '옆 업무 지움') write('t2', { deleted: true });
    if (e === '만료') { signal = () => {}; write('t2', { deleted: true }); write('t2', {}); pruned = ++seq_; rows.delete('t2'); void data.pull().catch(() => {}); transport.subscribe(() => {}); }
    if (e === '만들기') void data.commands.createTask({ id: 'n', title: '새', projectId: 'p1', date: task.date, startAt: '10:00', durationMin: 30 }).catch(() => {});
    if (e === '답') { answered = true; answer(ok); }
    await flush(); if (e === '만료' || seq.includes('만료')) { void data.pull().catch(() => {}); await flush(); }
    for (const [i, v] of sub.entries()) {
      const scope = i === 0 ? week : board;
      const want = live().filter((t) => matchesScope(t, scope)).map(strip); const got = [...v.values()] as Task[];
      const skip = (t: Task) => t.id === 't1' && !answered;
      const a = want.filter((t) => !skip(t)).map(text).sort().join(), b = got.filter((t) => !skip(t)).map((t) => text(t)).sort().join();
      if (a !== b) { late++; notes.push(`${e}: 서버 ${a} 화면 ${b}`); }
      for (const t of got) { if (t.version < (top.get(t.id) ?? 0)) back++; top.set(t.id, Math.max(top.get(t.id) ?? 0, t.version)); }
    }
  }
  await vi.advanceTimersByTimeAsync(40_000);
  const wrong = sub.some((v, i) => { const scope = i === 0 ? week : board; return live().filter((t) => matchesScope(t, scope)).map(strip).map(text).sort().join() !== ([...v.values()] as Task[]).map(text).sort().join(); });
  for (const l of leave) l.unsubscribe(); await data.dispose();
  return { late, back, wrong, notes };
}
it('전수', async () => {
  vi.useFakeTimers();
  const seqs: Ev[][] = []; const others = EVENTS.filter((e) => e !== '답');
  const N = 3;
  const grow = (s: Ev[]) => { if (s.length === N) { for (let i = 0; i <= N; i++) seqs.push([...s.slice(0, i), '답', ...s.slice(i)]); return; } for (const e of others) if (!s.includes(e)) grow([...s, e]); };
  grow([]);
  const t = { n: 0, late: 0, back: 0, wrong: 0 }; const ex: string[] = [];
  for (const s of seqs) for (const ok of [true, false]) { const r = await run(s, ok); t.n++; if (r.late) t.late++; if (r.back) t.back++; if (r.wrong) t.wrong++; if ((r.late || r.wrong || r.back) && ex.length < 8) ex.push(`${s.join('>')} ${ok} ${JSON.stringify(r)}`.slice(0, 500)); }
  out(JSON.stringify(t)); for (const e of ex) out(e);
}, 600_000);
