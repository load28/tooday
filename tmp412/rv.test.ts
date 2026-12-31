import type { Task, TaskChange, TaskScope } from '@tooday/shared';
import { expect, it, vi } from 'vitest';
import { AccountChangedError, SyncCursorExpiredError } from '@/entities/task/ports';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { deferred, make, server, task, week } from '@/entities/task/server-cache.fixture';
const detail = { kind: 'task', id: task.id } as const;
const say = (t: string) => console.log(`RV|${t}`);
const flush = async (n = 60) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const others = ['t2', 't3', 't4', 't5'];
async function five(realtime = true) {
  const remote = server(); for (const id of others) remote.rows.set(id, { ...task, id, syncSeq: 1, deleted: false });
  const data = make(remote.transport, { realtime }); await data.preload(week); await flush(); return { remote, data };
}
it.each([
  ['완료', (d: any) => d.commands.setTaskStatus({ taskId: 't1', status: 'done' }), { status: 'done' }],
  ['프로젝트', (d: any) => d.commands.moveTaskToProject({ taskId: 't1', projectId: null }), { projectId: null }],
  ['시각', (d: any) => d.commands.rescheduleTask({ taskId: 't1', startAt: '11:00' }), { startAt: '11:00' }],
  ['길이', (d: any) => d.commands.rescheduleTask({ taskId: 't1', durationMin: 60 }), { durationMin: 60 }],
  ['제목', (d: any) => d.commands.renameTask({ taskId: 't1', title: '내 제목' }), { title: '내 제목' }],
])('옛 행에서 %s만 저장하면 남의 다른 칸이 남는다', async (_n, act, mine) => {
  const { remote, data } = await five();
  const theirs = { title: '남의 제목', startAt: '15:00', durationMin: 90, status: 'doing' as const, projectId: 'p9' };
  remote.change(theirs); const answer = deferred<any>(); vi.mocked(remote.transport.changes).mockReturnValueOnce(answer.promise);
  await data.preload(detail); expect(data.taskView(detail).toArray).toMatchObject([task]);
  await act(data); expect(remote.rows.get('t1')).toMatchObject({ ...theirs, ...mine });
  answer.resolve({ tasks: [{ ...task, ...theirs, version: 2, syncSeq: 2, deleted: false }], projects: [], cursor: 2, hasMore: false }); await flush();
  expect(data.taskView(detail).toArray).toMatchObject([{ ...theirs, ...mine }]);
});
it('SSR(실시간 아님)에서는 당기지 않는다', async () => { const { remote, data } = await five(false); await data.preload(detail); await flush(); say(`SSR 델타 ${vi.mocked(remote.transport.changes).mock.calls.length}`); });
it('멈춘 델타 동안 다섯, 실패, 회복', async () => {
  vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(1);
  const { remote, data } = await five(); const ch = vi.mocked(remote.transport.changes); ch.mockClear(); const hang = deferred<any>(); ch.mockReturnValueOnce(hang.promise);
  for (const id of ['t1', ...others]) await data.preload({ kind: 'task', id }); const a = ch.mock.calls.length;
  hang.reject(new Error('timeout')); await vi.advanceTimersByTimeAsync(0); const b = ch.mock.calls.length, err = data.syncError.get() !== null; await vi.advanceTimersByTimeAsync(2999); const c = ch.mock.calls.length; await vi.advanceTimersByTimeAsync(2); say(`멈춘 델타: 여는 동안 ${a}, 실패 직후 ${b} 알림 ${err}, 3초 전 ${c}, 3초 뒤 ${ch.mock.calls.length} 알림 ${data.syncError.get() !== null}`);
});
it('바로 실패하는 동안 다섯', async () => {
  vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(1);
  const { remote, data } = await five(); const ch = vi.mocked(remote.transport.changes); ch.mockClear(); ch.mockRejectedValue(new Error('503')); vi.mocked(remote.transport.snapshot).mockClear().mockRejectedValue(new Error('503'));
  for (const id of ['t1', ...others]) { await data.preload({ kind: 'task', id }).catch(() => {}); await vi.advanceTimersByTimeAsync(100); }
  const a = ch.mock.calls.length; await vi.advanceTimersByTimeAsync(60_000); say(`바로 실패: 여는 동안 델타 ${a} 스냅샷 ${vi.mocked(remote.transport.snapshot).mock.calls.length}, 그 뒤 60초에 델타 ${ch.mock.calls.length - a}`);
});
it('계정이 바뀐 답', async () => {
  vi.useFakeTimers(); const { remote, data } = await five(); const ch = vi.mocked(remote.transport.changes); ch.mockClear(); ch.mockRejectedValue(new AccountChangedError()); await data.preload(detail).catch(() => {}); await vi.advanceTimersByTimeAsync(60_000); say(`계정 바뀜: 60초 동안 델타 ${ch.mock.calls.length}`);
});
const next = { kind: 'range', from: '2026-09-21', to: '2026-09-27' } as const; const board = { kind: 'project', projectId: 'p1' } as const;
const rng = (seed: number) => () => { seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; return seed / 2 ** 32; };
it('무작위: 처음 연 상세는 손으로 당기지 않아도 연 때의 서버와 같아진다', async () => {
  const N = Number(process.env.FUZZ ?? 2000); let opened = 0, instant = 0, bad = 0, badAlive = 0; const samples: string[] = [];
  const FROM = Number(process.env.FROM ?? 1); for (let s = FROM; s < FROM + N; s++) {
    const r = rng(s * 7919); const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)] as T; let cursor = 1, purged = 0; const rows = new Map<string, TaskChange>(); const ids = ['t1', 't2', 't3'];
    ids.forEach((id, i) => rows.set(id, { ...task, id, date: i === 2 ? '2026-09-23' : task.date, projectId: i === 1 ? 'p2' : 'p1', syncSeq: 1, deleted: false }));
    const plain = ({ syncSeq: _s, deleted: _d, ...row }: TaskChange): Task => row; const lag = () => (process.env.MACRO === 'net' ? new Promise<void>((ok) => setTimeout(ok, Math.floor(r() * 4))) : flush(Math.floor(r() * 25))); const alive = () => [...rows.values()].filter((x) => !x.deleted);
    const base = server().transport; const transport = { ...base, subscribe: () => () => {},
      snapshot: async (scope: TaskScope) => { await lag(); const a = { tasks: alive().filter((x) => matchesScope(x, scope)).map(plain), projects: [{ id: 'p1', name: 'a', color: 'blue' as const }], cursor }; await lag(); return a; },
      changes: async ({ cursor: since }: { cursor: number }) => { await lag(); if (since < purged) throw new SyncCursorExpiredError(); const rest = [...rows.values()].filter((x) => x.syncSeq > since).sort((a, b) => a.syncSeq - b.syncSeq); const page = rest.slice(0, 2).map((x) => ({ ...x })); const more = rest.length > 2; const a = { tasks: page, projects: [], cursor: more ? (page.at(-1)?.syncSeq ?? since) : cursor, hasMore: more }; await lag(); return a; },
      update: async ({ id, patch }: any) => { await lag(); const row = rows.get(id); if (!row || row.deleted) throw new Error('404'); const saved = { ...row, ...patch, version: row.version + 1, syncSeq: ++cursor }; rows.set(id, saved); await lag(); return { task: plain(saved) }; } };
    const data = createTaskServerCache('u1', transport as never, { realtime: true }); const log: string[] = []; const subs: (() => void)[] = [];
    const change = (id: string, patch: Partial<Task>, deleted = false) => { const row = rows.get(id); if (!row || row.deleted) return; rows.set(id, { ...row, ...patch, deleted, version: row.version + 1, syncSeq: ++cursor }); };
    const target = pick(ids);
    for (let k = 0; k < 9; k++) { const op = pick(['week', 'next', 'board', 'move', 'rename', 'delete', 'purge', 'save', 'pull', 'wait', 'other']); const id = pick(ids); log.push(`${op} ${id}`);
      const scope = op === 'week' ? week : op === 'next' ? next : op === 'board' ? board : op === 'other' && id !== target ? ({ kind: 'task', id } as const) : null;
      if (scope) { const p = data.preload(scope).then(() => { const x = data.taskView(scope).subscribeChanges(() => {}); subs.push(() => x.unsubscribe()); }).catch(() => {}); if (r() < 0.6) await p; }
      if (op === 'move') change(id, { date: pick(['2026-09-16', '2026-09-23', '2026-10-30']), projectId: pick(['p1', 'p2']) }); if (op === 'rename') change(id, { title: `n${k}` }); if (op === 'delete' && r() < 0.5) change(id, {}, true);
      if (op === 'purge') { purged = cursor; for (const [q, x] of rows) if (x.deleted) rows.delete(q); } if (op === 'save' && data.tasks.has(id)) void data.commands.renameTask({ taskId: id, title: `s${k}` }).catch(() => {}); if (op === 'pull') void data.pull().catch(() => {}); if (op === 'wait') await (process.env.MACRO === 'net' ? new Promise((ok) => setTimeout(ok, 6)) : flush(60)); }
    if (process.env.MACRO) await new Promise((ok) => setTimeout(ok, 0)); const scope = { kind: 'task', id: target } as const; let done = false; const opening = data.preload(scope).then(() => { done = true; }).catch(() => {}); await flush(process.env.MACRO === 'net' ? 40 : 8); if (done) instant++; await opening; opened++; const x = data.taskView(scope).subscribeChanges(() => {}); await flush(1500); await new Promise((ok) => setTimeout(ok, process.env.MACRO === 'net' ? 120 : 0)); await flush(1500);
    const show = (t?: Task) => (t ? `${t.title}/${t.date}/${t.projectId}/${t.version}` : '없음'); const seen = show(data.taskView(scope).toArray[0] as Task | undefined); const live = rows.get(target); const want = show(live && !live.deleted ? plain(live) : undefined);
    if (seen !== want) { bad++; if (want !== '없음') badAlive++; if (samples.length < 5) samples.push(`seed ${s} ${target} 봄 ${seen} 서버 ${want} :: ${log.join(' | ')}`); }
    x.unsubscribe(); for (const u of subs) u(); await data.dispose();
  }
  say(`FUZZ ${N}개: 연 것 ${opened}, 바로 ${instant}, 어긋남 ${bad}(살아 있는 업무 ${badAlive})`); for (const q of samples) say(q);
}, 1_200_000);
