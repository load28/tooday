import { it, vi } from 'vitest';
import { emptyInsights } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache as createOld } from '@/entities/task/server-cache-old';

const flush = async () => { for (let i = 0; i < 80; i++) await null; };
async function once(label: string, order: 'dispose-enter' | 'dispose' | 'enter-dispose', mode: 'seeded' | 'empty', later: number) {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  const open = new Map<unknown, string>();
  let fired = 0;
  const set = globalThis.setTimeout;
  const clear = globalThis.clearTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    const stack = (new Error().stack ?? '').split('\n').slice(2, 9).map((l) => l.trim().replace(/^at /, '').replace(/\(?.*node_modules\/(\.bun\/[^/]+\/node_modules\/)?/, '').replace(/.*\/src\//, 'src/')).join(' < ');
    const id = set(() => { open.delete(id); fired++; fn(); }, ms);
    open.set(id, `${ms}ms ${stack}`);
    return id;
  }) as never;
  globalThis.clearTimeout = ((id: never) => { open.delete(id); clear(id); }) as never;
  let asks = 0;
  const project = { id: 'p1', name: 'p1', color: 'blue' as const };
  const transport: TaskTransport = {
    snapshot: async () => ({ tasks: [], projects: [project], cursor: 1 }),
    changes: async () => ({ tasks: [], projects: [], cursor: 1, hasMore: false }),
    update: async () => { throw new Error(); }, create: async () => { throw new Error(); }, remove: async () => { throw new Error(); }, createProject: async () => { throw new Error(); },
    subscribe: () => () => {},
    summaries: async () => { asks++; return { projects: [{ ...project, totalCount: 1, doneCount: 0 }] }; },
    insights: async (input) => emptyInsights(input),
  };
  const data = createOld('u1', transport, mode === 'empty' ? {} : { initial: { userId: 'u1', cursor: 1, tasks: [], projects: [project], scopes: [{ kind: 'projects' }], summaries: [{ ...project, totalCount: 1, doneCount: 0 }] } });
  let sub = data.summaryView().subscribeChanges(() => {});
  await flush();
  vi.advanceTimersByTime(10);
  await flush();
  if (order !== 'enter-dispose') sub.unsubscribe();
  await data.dispose();
  await flush();
  const atDispose = [...open.values()];
  if (order === 'enter-dispose') sub.unsubscribe();
  if (order === 'dispose-enter') { sub = data.summaryView().subscribeChanges(() => {}); await flush(); }
  const rows: string[] = [];
  for (const ms of [0, 10, 1000, 60_000, 300_000, 700_000]) { vi.advanceTimersByTime(ms); await flush(); rows.push(`${ms}:${vi.getTimerCount()}`); }
  const beforeLeave = [...open.values()];
  const firedBefore = fired;
  if (order === 'dispose-enter') sub.unsubscribe();
  for (let i = 0; i < later; i++) { vi.advanceTimersByTime(400_000); await flush(); }
  console.log(`TIMER ${label} ${order} ${mode} 끝낸 직후 ${atDispose.length} | 시간별 ${rows.join(' ')} | 나가기 전 ${beforeLeave.length} 발화 ${firedBefore} | 나간 뒤 ${vi.getTimerCount()} 요청 ${asks}`);
  for (const line of atDispose) console.log(`  직후 ${line}`);
  for (const line of beforeLeave) console.log(`  전 ${line}`);
  for (const line of open.values()) console.log(`  뒤 ${line}`);
  globalThis.setTimeout = set;
  globalThis.clearTimeout = clear;
  vi.useRealTimers();
}
it('타이머', { timeout: 120_000 }, async () => {
  const order = (process.env.ORDER ?? 'dispose-enter') as 'dispose-enter';
  for (const mode of ['seeded', 'empty'] as const) for (let i = 0; i < 3; i++) await once(`${i + 1}번째`, order, mode, 3);
});
