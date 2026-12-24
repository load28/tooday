import { appendFileSync } from 'node:fs';
import type { Task } from '@tooday/shared';
import { it } from 'vitest';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
const out = (l: string) => appendFileSync(process.env.OUT ?? '/tmp/o', `## ${l}\n`);
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const micro = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const macro = () => new Promise((r) => setTimeout(r, 0));
async function run(stuck: boolean, gap: number, kind: 'micro' | 'macro', kindOf: 'task' | 'project') {
  const { transport } = createOnlineOnlyTransport(); const far = { ...task, id: 'far', date: '2026-01-01', projectId: kindOf === 'project' ? project.id : null };
  const rows = new Map<string, Task>([task, { ...task, id: 'r' }, far].map((t) => [t.id, t])); let seq = 1, asked = 0; const log: (Task & { syncSeq: number; deleted: boolean })[] = [];
  const scope = kindOf === 'task' ? ({ kind: 'task', id: 'far' } as const) : ({ kind: 'project', projectId: project.id } as const);
  let fail = () => {}; let deliver = () => {};
  transport.snapshot = async (s) => { if (s.kind === kindOf) { asked++; if (asked === 1) await new Promise((_, no) => { fail = () => no(new Error('503')); }); } return { tasks: [...rows.values()].filter((t) => matchesScope(t, s)), projects: [project], cursor: seq }; };
  let first = true; transport.changes = async ({ cursor }) => { if (!first) { await new Promise<void>((r) => { deliver = r; }); } return { tasks: log.filter((r) => r.syncSeq > cursor), projects: [], cursor: seq, hasMore: false }; };
  transport.subscribe = () => () => {}; transport.update = () => new Promise(() => {});
  const data = createTaskServerCache('u1', transport); await data.preload(week); data.taskView(week).subscribeChanges(() => {});
  if (stuck) { void data.commands.setTaskStatus({ taskId: task.id, status: 'done' }).catch(() => {}); await macro(); }
  first = false; let opened: boolean | null = null; void data.preload(scope).then(() => { opened = true; }, () => { opened = false; }); await macro();
  const next = { ...(rows.get('r') as Task), title: '다른 기기', version: 2 }; rows.set('r', next); log.push({ ...next, syncSeq: ++seq, deleted: false });
  void data.pull().catch(() => {}); await macro();
  const wait = async (n: number) => { if (kind === 'micro') await micro(n); else for (let i = 0; i < n; i++) await macro(); };
  if (gap >= 0) { deliver(); await wait(gap); fail(); } else { fail(); await wait(-gap); deliver(); }
  for (let i = 0; i < 8; i++) { await macro(); deliver(); }
  const n = asked; const was = opened; let again = '열림'; await Promise.race([data.preload(scope), new Promise((_, no) => setTimeout(() => no(new Error()), 300))]).catch(() => { again = '안 열림'; }); if (data.taskView(scope).size === 0) again = '빔';
  const r = { opened: was, asked: n, again }; void data.dispose(); return r;
}
it('겹침', async () => {
  for (const kindOf of ['task', 'project'] as const) for (const stuck of [true, false]) for (const kind of ['micro', 'macro'] as const) {
    let open = 0, n = 0, req = 0, bad = 0; const gaps: number[] = []; const max = kind === 'micro' ? 40 : 6;
    for (let gap = -max; gap <= max; gap++) { const r = await run(stuck, gap, kind, kindOf); n++; req += r.asked; if (r.opened) { open++; gaps.push(gap); } if (r.again !== '열림') bad++; }
    out(`${kindOf} 멈춘 저장 ${stuck ? '있음' : '없음'} ${kind}: ${n}개 중 처음에 열림 ${open} [${gaps.join(',')}], 요청 ${req}, 다시 열어도 안 열림 ${bad}`);
  }
}, 100_000);
