import { appendFileSync } from 'node:fs';
import type { Task, TaskScope } from '@tooday/shared';
import { it, vi } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const satisfies TaskScope;
const far: Task = { ...task, id: 'far', title: '먼 업무', date: '2026-01-01', projectId: null };
async function world() {
  const { transport } = createOnlineOnlyTransport();
  const rows = [task, { ...task, id: 't2', title: '둘' }, far];
  let release = () => {}; let fail = () => {}; let signal = () => {}; let calls = 0;
  const asks: string[] = [];
  let delta: Task[] = [];
  transport.snapshot = async (s) => { asks.push(s.kind); return { tasks: rows.filter((t) => matchesScope(t, s)), projects: [project], cursor: 1 }; };
  transport.update = ({ id, patch }) => new Promise((ok, no) => { calls++; release = () => ok({ task: { ...(rows.find((x) => x.id === id) as Task), ...patch, version: 2 } }); fail = () => no(new Error('x')); });
  transport.changes = async ({ cursor }) => ({ tasks: cursor < 5 ? delta.map((t) => ({ ...t, syncSeq: 5, deleted: false })) : [], projects: [], cursor: delta.length ? 5 : 1, hasMore: false });
  transport.create = async (i) => ({ task: { ...task, ...i, version: 1 } });
  transport.subscribe = (cb) => { signal = cb; return () => {}; };
  const data = createTaskServerCache('u1', transport);
  await data.preload(week); const view = data.taskView(week); const log: string[] = [];
  const show = () => [...view.values()].map((t) => `${t.id}:${t.title}:${t.status}:v${t.version}`).join(' ');
  view.subscribeChanges((c) => log.push(`[${c.map((x) => `${x.type} ${x.key} ${x.value.status}`).join(', ')}] => ${show()}`));
  return { data, asks, log, show, release: () => release(), fail: () => fail(), remote: (t: Task[]) => { delta = t; signal(); } };
}
const quick = async (p: Promise<unknown>) => Promise.race([p.then(() => '됨', (e) => `오류 ${e}`), vi.advanceTimersByTimeAsync(29_000).then(() => '29초 안에 안 됨')]);
for (const end of ['성공', '실패']) it(end, async () => {
  vi.useFakeTimers();
  for (const what of ['상세 열기', '만들기', '지우기', '다른 기기의 변경']) {
    const w = await world(); await vi.advanceTimersByTimeAsync(1000); w.log.length = 0; w.asks.length = 0;
    const save = w.data.commands.setTaskStatus({ taskId: 't1', status: 'done' }).then(() => '저장됨', () => '저장 실패');
    await vi.advanceTimersByTimeAsync(10);
    let r = '';
    if (what === '상세 열기') { r = await quick(w.data.preload({ kind: 'task', id: 'far' })); r += ` 상세 ${[...w.data.taskView({ kind: 'task', id: 'far' }).values()].map((t) => t.title)}`; }
    if (what === '만들기') r = await quick(w.data.commands.createTask({ id: 'n', title: '새것', projectId: null, date: task.date, startAt: '10:00', durationMin: 30 }));
    if (what === '지우기') r = await quick(w.data.commands.deleteTask({ taskId: 't2' }));
    if (what === '다른 기기의 변경') { w.remote([{ ...task, id: 't2', title: '바뀜', version: 3 }]); let t = 0; while (t < 29_000 && !w.show().includes('바뀜')) { await vi.advanceTimersByTimeAsync(10); t += 10; } r = w.show().includes('바뀜') ? `${t}ms에 보임` : '29초 안에 안 보임'; }
    const during = w.show(); const n = w.log.length;
    if (end === '성공') w.release(); else w.fail();
    const s = await save; await vi.advanceTimersByTimeAsync(100);
    out(`${what} (저장 ${end}): ${r} | 도는 중 ${during} | ${s} ${w.show()} | 물음 ${w.asks} | 알림 ${n} 다음 ${w.log.slice(n).join(' ; ')}`);
    await w.data.dispose();
  }
}, 60_000);
it('비용', async () => {
  vi.useRealTimers();
  for (const n of [100, 1000, 5000]) {
    const w = await world(); const many = Array.from({ length: n }, (_, i) => ({ ...task, id: `m${i}`, title: `m${i}`, version: 1 }));
    w.remote(many); await vi.waitFor(() => { if (w.data.tasks.size < n) throw new Error('x'); }, { timeout: 20_000 });
    void w.data.commands.setTaskStatus({ taskId: 'm1', status: 'done' }).catch(() => {}); await new Promise((r) => setTimeout(r, 50));
    const t0 = performance.now(); const p = w.data.commands.createTask({ id: 'n', title: '새것', projectId: null, date: task.date, startAt: '10:00', durationMin: 30 }).then(() => performance.now() - t0);
    const got = await Promise.race([p, new Promise((r) => setTimeout(() => r('안 됨'), 3000))]); const t1 = performance.now(); w.release(); await new Promise((r) => setTimeout(r, 300));
    out(`행 ${n}: 저장 중 만들기 ${typeof got === 'number' ? got.toFixed(1) : got}ms, 끝난 뒤 v2 ${w.data.tasks.get('m1')?.version}`);
    await w.data.dispose();
  }
}, 60_000);
