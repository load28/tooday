import { expect, it } from 'vitest';
import type { SyncChangesResponse } from '@tooday/shared';
import { EMPTY_INSIGHTS } from '@/entities/task/insights.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache as createNew } from '@/entities/task/server-cache';
import { createTaskServerCache as createOld } from '@/entities/task/server-cache-old';

const week = { kind: 'range', from: '2026-09-14', to: '2026-09-20' } as const;
const macro = () => new Promise<void>((resolve) => setImmediate(resolve));
async function reads(create: typeof createNew, ticks: number, task: boolean) {
  let listener = () => {};
  let count = 0;
  const pending: Array<(value: SyncChangesResponse) => void> = [];
  const unused = async (): Promise<never> => { throw new Error('unused'); };
  const transport: TaskTransport = {
    snapshot: async () => ({ tasks: [], projects: [], cursor: 1 }),
    changes: () => { count++; return new Promise((resolve) => pending.push(resolve)); },
    subscribe: (next) => { listener = next; return () => {}; },
    summaries: async () => ({ projects: [] }), insights: async () => EMPTY_INSIGHTS,
    update: unused, create: unused, remove: unused, createProject: unused,
  };
  const data = create('u1', transport, { realtime: true });
  await data.preload(week);
  await macro();
  const last = { tasks: [], projects: [], cursor: 1, hasMore: false };
  pending.shift()?.(last);
  if (task) await macro();
  for (let i = 0; i < ticks; i++) await Promise.resolve();
  listener();
  for (let i = 0; i < 6; i++) { await macro(); pending.shift()?.(last); }
  await data.dispose();
  return count;
}
it('신호를 놓치는 마이크로태스크 구간', async () => {
  for (const [name, create] of [['old', createOld as unknown as typeof createNew], ['new', createNew]] as const) {
    const lost: number[] = [];
    for (let ticks = 0; ticks < 40; ticks++) if ((await reads(create, ticks, false)) < 2) lost.push(ticks);
    console.log(`WINDOW ${name} lost=${JSON.stringify(lost)} asTask=${await reads(create, 0, true)}`);
  }
  expect(true).toBe(true);
});
