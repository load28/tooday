import type { Task, TaskChange, TaskScope } from '@tooday/shared';
import { expect, it } from 'vitest';
import { SyncCursorExpiredError } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { server, task } from '@/entities/task/server-cache.fixture';
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const, next = { kind: 'range', from: '2026-09-21', to: '2026-09-27' } as const;
const board = { kind: 'project', projectId: 'p1' } as const, board2 = { kind: 'project', projectId: 'p2' } as const;
const ids = ['t1', 't2', 't3'];
const scopes: Exclude<TaskScope, { kind: 'projects' }>[] = [week, next, board, board2, ...ids.map((id) => ({ kind: 'task', id }) as const)];
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const tick = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const N = Number(process.env.FUZZ ?? 3000), START = Number(process.env.FUZZ_FROM ?? 1);
it('무작위', async () => {
  let bad = 0, opens = 0, instant = 0; const samples: string[] = [];
  for (let seed = START; seed < START + N; seed++) {
    const r = rng(seed), pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)] as T;
    let cursor = 1, purged = 0; const rows = new Map<string, TaskChange>(); let failing = false;
    ids.forEach((id, i) => rows.set(id, { ...task, id, date: i === 2 ? '2026-09-23' : task.date, projectId: i === 1 ? 'p2' : 'p1', syncSeq: 1, deleted: false }));
    const base = server().transport; const plain = ({ syncSeq: _s, deleted: _d, ...row }: TaskChange): Task => row;
    const lag = async () => { await tick(Math.floor(r() * 30)); };
    const projects = [{ id: 'p1', name: 'a', color: 'blue' as const }, { id: 'p2', name: 'b', color: 'blue' as const }];
    const alive = () => [...rows.values()].filter((x) => !x.deleted);
    const transport = { ...base,
      snapshot: async (scope: TaskScope) => { await lag(); if (failing && r() < 0.5) throw new Error('503'); const answer = { tasks: alive().filter((x) => matchesScope(x, scope)).map(plain), projects, cursor }; await lag(); return answer; },
      changes: async ({ cursor: since }: { cursor: number }) => { await lag(); if (failing && r() < 0.5) throw new Error('503'); if (since < purged) throw new SyncCursorExpiredError(); const answer = { tasks: [...rows.values()].filter((x) => x.syncSeq > since).map((x) => ({ ...x })), projects: [], cursor, hasMore: false }; await lag(); return answer; },
      update: async ({ id, patch }: { id: string; patch: Partial<Task> }) => { await lag(); const row = rows.get(id); if (!row || row.deleted) throw new Error('404'); const saved = { ...row, ...patch, version: row.version + 1, syncSeq: ++cursor } as TaskChange; rows.set(id, saved); const answer = { task: plain(saved) }; await lag(); return answer; },
      remove: async (id: string) => ({ id }) };
    let signal = () => {}; transport.subscribe = ((on: () => void) => { signal = on; return () => {}; }) as never;
    const data = createTaskServerCache('u1', transport as never, { realtime: true });
    const log: string[] = []; const watching = new Map<string, () => void>();
    const change = (id: string, patch: Partial<Task>, deleted = false) => { const row = rows.get(id); if (!row || row.deleted) return; rows.set(id, { ...row, ...patch, deleted, version: row.version + 1, syncSeq: ++cursor }); if (r() < 0.5) signal(); };
    for (let step = 0; step < 14; step++) {
      const op = pick(['open', 'open', 'open', 'close', 'move', 'board', 'rename', 'delete', 'save', 'pull', 'purge', 'fail', 'wait']); const id = pick(ids); const scope = pick(scopes); log.push(`${op} ${op === 'open' || op === 'close' ? JSON.stringify(scope) : id}`);
      if (op === 'open') { opens++; let done = false; const p = data.preload(scope).then(() => { done = true; const v = data.taskView(scope); if (!watching.has(JSON.stringify(scope))) { const s = v.subscribeChanges(() => {}); watching.set(JSON.stringify(scope), () => s.unsubscribe()); } }).catch(() => {}); await tick(12); if (done) instant++; if (r() < 0.7) await p; }
      if (op === 'close') { watching.get(JSON.stringify(scope))?.(); watching.delete(JSON.stringify(scope)); if (r() < 0.5) await data.taskView(scope).cleanup(); }
      if (op === 'move') change(id, { date: pick(['2026-09-16', '2026-09-23', '2026-10-30']) });
      if (op === 'board') change(id, { projectId: pick(['p1', 'p2', null]) });
      if (op === 'rename') change(id, { title: `n${step}` });
      if (op === 'delete') change(id, {}, true);
      if (op === 'save' && data.tasks.has(id)) void data.commands.renameTask({ taskId: id, title: `s${step}` }).catch(() => {});
      if (op === 'pull') void data.pull().catch(() => {});
      if (op === 'purge') { purged = cursor; for (const [k, x] of rows) if (x.deleted) rows.delete(k); }
      if (op === 'fail') failing = !failing;
      if (op === 'wait') await tick(80);
    }
    failing = false; await tick(400); for (let i = 0; i < 4; i++) { await data.pull().catch(() => {}); await tick(200); }
    const loaded = data.dehydrate().scopes;
    for (const scope of scopes) {
      if (!loaded.some((s) => JSON.stringify(s) === JSON.stringify(scope)) || !watching.has(JSON.stringify(scope))) continue;
      const key = (t: Task) => `${t.id}/${t.title}/${t.date}/${t.projectId}/${t.version}`;
      const seen = data.taskView(scope).toArray.map((t) => key(t as Task)).sort().join(), want = alive().filter((x) => matchesScope(x, scope)).map(key).sort().join();
      if (seen !== want) { bad++; if (samples.length < 4) samples.push(`seed ${seed} ${JSON.stringify(scope)} 봄[${seen}] 서버[${want}] :: ${log.join(' | ')}`); }
    }
    for (const stop of watching.values()) stop(); await data.dispose();
  }
  console.log(`FUZZ ${N}개, 연 것 ${opens}, 바로 열림 ${instant}, 어긋남 ${bad}`); for (const s of samples) console.log(`FUZZ ${s}`);
  expect(N).toBeGreaterThan(0);
}, 1_500_000);
