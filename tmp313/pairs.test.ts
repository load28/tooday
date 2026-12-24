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
const OTHERS = ['열기', '열기 실패', 't1 고침', 't1 옮김', 't1 지움', 't3 고침', 't3 지움', '만료', '만들기', '떠남', '끝냄'] as const;
type Ev = (typeof OTHERS)[number] | '답1' | '답2';
const strip = ({ syncSeq: _s, deleted: _d, ...t }: TaskChange): Task => t;
const text = (t: Task) => `${t.id}|${t.title}|${t.date}|${t.status}|${t.version}`;
async function run(seq: Ev[], target: string, ok1: boolean, ok2: boolean) {
  const { transport } = createOnlineOnlyTransport();
  let at = 3, pruned = 0; let signal = () => {};
  const rows = new Map<string, TaskChange>(['t1', 't2', 't3'].map((id, i) => [id, { ...task, id, syncSeq: i + 1, deleted: false }]));
  const live = () => [...rows.values()].filter((r) => !r.deleted);
  const write = (id: string, p: Partial<TaskChange>) => { const r = rows.get(id); if (!r || r.deleted) return false; rows.set(id, { ...r, ...p, version: r.version + 1, syncSeq: ++at }); signal(); return true; };
  const snap = (s: TaskScope) => structuredClone({ tasks: live().filter((t) => matchesScope(t, s)).map(strip), projects: [project], cursor: at });
  let gate: { due: number; go(): void } | undefined; let gating: 'ok' | 'bad' | undefined; let step = 0;
  transport.snapshot = (s) => {
    if (s.kind !== 'project' || !gating) return Promise.resolve(snap(s));
    const how = gating; gating = undefined; const answer = snap(s);
    return new Promise((yes, no) => { gate = { due: step + 1, go: () => (how === 'ok' ? yes(answer) : no(new Error('503'))) }; });
  };
  transport.changes = async ({ cursor }) => { if (cursor < pruned) throw new SyncCursorExpiredError(); return structuredClone({ tasks: [...rows.values()].filter((r) => r.syncSeq > cursor), projects: [], cursor: at, hasMore: false }); };
  const asked: ((good: boolean) => void)[] = []; const early = new Map<number, boolean>(); let calls = 0;
  transport.update = ({ id, patch }) => new Promise((yes, no) => { const n = calls++; asked[n] = (good) => { if (!good || !write(id, patch)) no(new Error('x')); else yes({ task: strip(structuredClone(rows.get(id) as TaskChange)) }); }; const e = early.get(n); if (e !== undefined) asked[n]?.(e); });
  const reply = (n: number, good: boolean) => { if (asked[n]) asked[n](good); else early.set(n, good); };
  transport.create = async (i) => { const t = { ...task, ...i, version: 1 }; rows.set(i.id, { ...t, syncSeq: ++at, deleted: false }); signal(); return { task: t }; };
  transport.subscribe = (cb) => { signal = () => { void Promise.resolve().then(cb); }; return () => { signal = () => {}; }; };
  const data = createTaskServerCache('u1', transport);
  const open = new Map<string, { scope: typeof week | typeof board; stop(): void }>();
  const show = (k: string, scope: typeof week | typeof board) => { const s = data.taskView(scope).subscribeChanges(() => {}); open.set(k, { scope, stop: () => s.unsubscribe() }); };
  await data.preload(week); show('w', week);
  const flush = () => vi.advanceTimersByTimeAsync(5);
  await flush();
  const ended = [false, false];
  const saves = [data.commands.setTaskStatus({ taskId: 't1', status: 'done' }), data.commands.renameTask({ taskId: target, title: '고침2' })].map((p, i) => p.then(() => { ended[i] = true; }, () => { ended[i] = true; }));
  await flush();
  let late = 0, back = 0, openEnd = '', closed = false; const top = new Map<string, number>(); const notes: string[] = [];
  for (const e of seq) {
    step++;
    if (gate && gate.due <= step) { gate.go(); gate = undefined; await flush(); }
    if (closed) { if (e === '답1') reply(0, ok1); if (e === '답2') reply(1, ok2); await flush(); continue; }
    if (e === '열기' || e === '열기 실패') { gating = e === '열기' ? 'ok' : 'bad'; void data.preload(board).then(() => { openEnd += '됨'; if (!closed) show('b', board); }, () => { openEnd += '오류'; }); }
    if (e === 't1 고침') write('t1', { title: '바뀜' });
    if (e === 't1 옮김') write('t1', { date: '2026-08-01', projectId: 'p2' });
    if (e === 't1 지움') write('t1', { deleted: true });
    if (e === 't3 고침') write('t3', { title: '셋 바뀜' });
    if (e === 't3 지움') write('t3', { deleted: true });
    if (e === '만료') { const keep = signal; signal = () => {}; write('t3', { deleted: true }); pruned = ++at; rows.delete('t3'); signal = keep; void data.pull().catch(() => {}); }
    if (e === '만들기') void data.commands.createTask({ id: 'n', title: '새', projectId: 'p1', date: task.date, startAt: '10:00', durationMin: 30 }).catch(() => {});
    if (e === '떠남') { open.get('w')?.stop(); open.delete('w'); }
    if (e === '끝냄') { closed = true; for (const v of open.values()) v.stop(); open.clear(); void data.dispose(); }
    if (e === '답1') reply(0, ok1);
    if (e === '답2') reply(1, ok2);
    await flush();
    for (const [k, { scope }] of open) {
      const busy = new Set([...(ended[0] ? [] : ['t1']), ...(ended[1] ? [] : [target])]);
      const v = data.taskView(scope);
      const want = live().filter((t) => matchesScope(t, scope) && !busy.has(t.id)).map((t) => text(strip(t))).sort().join(), got = ([...v.values()] as Task[]).filter((t) => !busy.has(t.id)).map(text).sort().join();
      if (want !== got) { late++; notes.push(`${e}@${k}: 서버 ${want} 화면 ${got}`); }
      for (const t of v.values()) { if (busy.has(t.id)) continue; if (t.version < (top.get(t.id) ?? 0)) { back++; notes.push(`되돌아감 ${t.id}`); } top.set(t.id, Math.max(top.get(t.id) ?? 0, t.version)); }
    }
  }
  if (gate) { gate.go(); gate = undefined; }
  await vi.advanceTimersByTimeAsync(40_000);
  const hung = ended.filter((x) => !x).length;
  let wrong = '';
  if (!closed) {
    for (const scope of [week, board]) {
      await data.preload(scope).catch(() => { wrong += '안 열림 '; }); await flush();
      const want = live().filter((t) => matchesScope(t, scope)).map((t) => text(strip(t))).sort().join(), got = ([...data.taskView(scope).values()] as Task[]).map(text).sort().join();
      if (want !== got) wrong += `서버 ${want} 화면 ${got} `;
    }
    for (const v of open.values()) v.stop();
    await data.dispose();
  }
  await Promise.race([Promise.all(saves), vi.advanceTimersByTimeAsync(100)]);
  return { late, back, wrong, hung, openEnd, notes };
}
it('저장 둘', async () => {
  vi.useFakeTimers();
  const t = { n: 0, late: 0, back: 0, wrong: 0, hung: 0 }; const ends: Record<string, number> = {}; const ex: string[] = [];
  for (const a of OTHERS) for (const b of OTHERS) if (a !== b && !(a.startsWith('열기') && b.startsWith('열기')))
    for (const seq of mix([a, b])) for (const target of ['t1', 't2']) for (const ok1 of [true, false]) for (const ok2 of [true, false]) {
      const r = await run(seq, target, ok1, ok2); t.n++;
      if (r.late) t.late++; if (r.back) t.back++; if (r.wrong) t.wrong++; if (r.hung) t.hung++;
      if (seq.some((e) => e.startsWith('열기'))) { const k = `${seq.includes('열기') ? '열기' : '열기 실패'}→${r.openEnd}${seq.includes('끝냄') ? ' (끝냄)' : ''}`; ends[k] = (ends[k] ?? 0) + 1; }
      if ((r.wrong || r.back || r.hung || (r.late && process.env.SHOWLATE)) && ex.length < 12) ex.push(`${seq.join('>')} 둘째 ${target} ${ok1} ${ok2} ${JSON.stringify(r)}`.slice(0, 600));
    }
  out(JSON.stringify(t)); out(JSON.stringify(ends)); for (const e of ex) out(e);
}, 900_000);
function mix(others: Ev[]): Ev[][] {
  const res: Ev[][] = [];
  const grow = (s: Ev[], rest: Ev[], a1: boolean, a2: boolean) => {
    if (!rest.length && a1 && a2) { res.push(s); return; }
    if (rest.length) grow([...s, rest[0] as Ev], rest.slice(1), a1, a2);
    if (!a1) grow([...s, '답1'], rest, true, a2);
    if (!a2) grow([...s, '답2'], rest, a1, true);
  };
  grow([], others, false, false);
  return res;
}
