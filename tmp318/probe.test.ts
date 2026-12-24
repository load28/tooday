import { appendFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { createLiveQueryCollection } from '@tanstack/react-db';
import { focusManager } from '@tanstack/react-query';
import type { Project, Task, TaskRangeResponse, TaskScope } from '@tooday/shared';
import { expect, it } from 'vitest';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import { SyncCursorExpiredError, type TaskTransport } from '@/entities/task/ports';
import { taskQuery } from '@/entities/task/queries';
import { matchesScope } from '@/entities/task/scope';
import { createTaskServerCache } from '@/entities/task/server-cache';

const out = (line: string) => appendFileSync(process.env.OUT ?? '/tmp/out.txt', `## ${line}\n`);
const project: Project = { id: 'p1', name: 'A', color: 'blue' };
const base: Task = { id: 't1', projectId: 'p1', title: '하나', date: '2026-09-16', startAt: '09:00', durationMin: 30, status: 'todo', version: 1 };
const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const detail = { kind: 'task', id: 'away' } as const;
const micro = async (n: number) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
const rest = async () => { for (let i = 0; i < 6; i++) await new Promise((ok) => setTimeout(ok)); };

async function world() {
  const rows = new Map<string, Task>([['t1', base], ['side', { ...base, id: 'side' }], ['away', { ...base, id: 'away', title: '먼', date: '2026-08-01', projectId: null }]]);
  const asked: string[] = [];
  let seq = 1; let down = false; let expired = false; let pending: ReturnType<typeof Promise.withResolvers<TaskRangeResponse>> | undefined; let gate = false;
  const answer = (scope: TaskScope): TaskRangeResponse => ({ tasks: [...rows.values()].filter((t) => matchesScope(t, scope)), projects: [project], cursor: seq });
  const update = Promise.withResolvers<{ task: Task }>();
  const transport: TaskTransport = {
    snapshot: async (scope) => {
      asked.push(scope.kind);
      if (gate && scope.kind === 'task') { pending = Promise.withResolvers(); return pending.promise; }
      if (down && scope.kind === 'task') throw new Error('503');
      return answer(scope);
    },
    changes: async ({ cursor }) => { if (expired) { expired = false; throw new SyncCursorExpiredError(); } return { tasks: cursor < seq ? [...rows.values()].map((t) => ({ ...t, syncSeq: seq, deleted: false })) : [], projects: [], cursor: seq, hasMore: false }; },
    update: () => update.promise,
    create: async (input) => ({ task: { ...base, ...input } }),
    remove: async (id) => ({ id }),
    createProject: async () => { throw new Error('no'); },
    subscribe: () => () => {},
    summaries: async () => ({ projects: [] }),
    insights: async () => EMPTY_INSIGHTS,
  };
  const make = () => createTaskServerCache('u1', transport, { realtime: false });
  const data = make();
  await data.preload(week);
  const saving = data.commands.setTaskStatus({ taskId: 't1', status: 'done' }).catch(() => {});
  await rest();
  return {
    data, asked, saving, update, make,
    down: (x: boolean) => { down = x; }, expire: () => { expired = true; }, gate: (x: boolean) => { gate = x; }, pending: () => pending, answer,
    change: async () => { seq += 1; rows.set('side', { ...(rows.get('side') as Task), title: `옆${seq}`, version: seq }); await data.pull(); },
    details: () => asked.filter((k) => k === 'task').length,
    async end() { update.resolve({ task: { ...base, status: 'done', version: 2 } }); await saving; await data.dispose(); },
  };
}
const titles = (data: Awaited<ReturnType<typeof world>>['data']) => data.taskView(detail).toArray.map((t) => t.title).join();
const opened = (p: Promise<unknown>) => Promise.race([p.then(() => '열림', () => '오류'), new Promise((ok) => setTimeout(() => ok('멈춤'), 300))]);

it('실패와 변경이 겹치는 때', async () => {
  const tally: Record<string, number> = {}; const lucky: string[] = [];
  for (const recovered of [true, false]) for (let gap = 0; gap <= 40; gap++) for (const first of ['실패', '변경']) for (const twice of [false, true]) {
    const w = await world();
    w.gate(true);
    const opening = w.data.preload(detail);
    const result = opened(opening);
    await rest();
    w.gate(false); w.down(!recovered);
    const fail = () => w.pending()?.reject(new Error('503'));
    const change = () => { void w.change().catch(() => {}); };
    if (first === '실패') { fail(); await micro(gap); change(); } else { change(); await micro(gap); fail(); }
    if (twice) { await micro(3); change(); }
    const got = await result; await rest();
    const status = w.data.taskView(detail).status; const before = w.details();
    w.down(false);
    const again = got === '열림' ? '-' : await opened(w.data.preload(detail));
    const key = `${recovered ? '그새 살아남' : '계속 503'}: 처음 ${got}(${status}) 다시 ${again} 업무 "${titles(w.data)}" 요청 ${before}+${w.details() - before}`;
    tally[key] = (tally[key] ?? 0) + 1; if (got === '열림') lucky.push(`${first}${gap}${twice ? '둘' : ''}`);
    await w.end();
  }
  for (const [k, n] of Object.entries(tally)) out(`겹침 ${n}개 ${k}`); out(`되묻기로 열린 때 ${lucky.join(' ')}`);
}, 200_000);

it('다시 여는 길', async () => {
  const ways: Record<string, (w: Awaited<ReturnType<typeof world>>) => Promise<unknown>> = {
    '다시 열기': (w) => w.data.preload(detail),
    '창으로 돌아온 뒤 다시 열기': async (w) => { focusManager.setFocused(false); focusManager.setFocused(true); await rest(); return w.data.preload(detail); },
    '미리 열기 둘을 함께': (w) => Promise.all([w.data.preload(detail), w.data.preload(detail)]),
    '실패한 채 두 번 열다가': async (w) => { w.down(true); await w.data.preload(detail).catch(() => {}); await w.change(); await w.data.preload(detail).catch(() => {}); await w.change(); w.down(false); return w.data.preload(detail); },
    '같은 범위를 쓰는 다른 조회가 먼저 연 뒤': async (w) => { const other = createLiveQueryCollection({ query: taskQuery(w.data, detail), startSync: true }); await other.preload(); await w.change(); const r = await w.data.preload(detail); await other.cleanup(); return r; },
    '커서 만료 뒤': async (w) => { w.expire(); await w.change(); return w.data.preload(detail); },
    '저장이 끝난 뒤': async (w) => { w.update.resolve({ task: { ...base, status: 'done', version: 2 } }); await w.saving; await w.change(); return w.data.preload(detail); },
    '계정을 바꿔 새 캐시에서': async (w) => { await w.data.dispose(); const next = w.make(); await next.preload(detail); expect(next.taskView(detail).toArray).toHaveLength(1); await next.dispose(); return undefined; },
  };
  for (const [name, reopen] of Object.entries(ways)) {
    const w = await world();
    w.down(true);
    await w.data.preload(detail).catch(() => {});
    const first = w.details();
    for (let i = 0; i < 10; i++) await w.change();
    await rest();
    const during = w.details() - first;
    w.down(false);
    const got = await opened(reopen(w));
    out(`길 ${name}: 변경 10번에 ${during}, ${got} "${titles(w.data)}" 요청 +${w.details() - first - during}`);
    await w.end().catch(() => {});
  }
}, 60_000);

it('멈춘 저장이 없을 때 다시 열기', async () => {
  const w = await world();
  w.update.resolve({ task: { ...base, status: 'done', version: 2 } }); await w.saving;
  w.down(true); await w.data.preload(detail).catch(() => {}); const first = w.details();
  for (let i = 0; i < 10; i++) await w.change();
  const during = w.details() - first; w.down(false); const got = await opened(w.data.preload(detail));
  out(`저장 없음: 변경 10번에 ${during}, ${got} 요청 +${w.details() - first - during}`);
  await w.end();
});

it('오래 연 탭의 기억', async () => {
  setFlagsFromString('--expose_gc'); const gc = runInNewContext('gc') as () => void;
  const w = await world();
  const refs: WeakRef<object>[] = [];
  const kinds = [WeakMap.prototype, Map.prototype] as unknown as { set: (key: object, value: unknown) => unknown }[];
  for (const kind of kinds) {
    const add = kind.set;
    kind.set = function (this: unknown, key: object, value: unknown) {
      if (value instanceof Promise && typeof (key as { requestSnapshot?: unknown })?.requestSnapshot === 'function' && !refs.some((r) => r.deref() === key)) refs.push(new WeakRef(key));
      return add.call(this, key, value);
    };
  }
  w.down(true);
  for (let i = 0; i < 200; i++) { await w.data.preload(detail).catch(() => {}); await w.change(); }
  for (let i = 0; i < 5; i++) { await rest(); gc(); }
  out(`기억: 실패하며 다시 연 구독 ${refs.length}개 가운데 남은 것 ${refs.filter((r) => r.deref()).length}, 요청 ${w.details()}`);
  await w.end();
}, 120_000);
