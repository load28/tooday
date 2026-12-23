import { it } from 'bun:test';
import { SqlProjectStore, SqlTaskStore } from '#bff/modules/task/adapters/sql';
import { testDatabase } from '#bff/platform/db/testing';

const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';
const kind = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled' ? 'ok' : String((r.reason as { code?: string }).code ?? (r.reason as Error).message);

it('race', async () => {
  const db = await testDatabase();
  for (const id of [A, B]) await db.insertInto('users').values({ id, email: `${id}@t.app`, name: id, password_hash: 'x' }).execute();
  const tasks = new SqlTaskStore(db, 100000);
  const projects = new SqlProjectStore(db, 100000);
  const t = { title: 't', projectId: null, date: '2026-07-04', startAt: '13:30', durationMin: 120 } as const;
  const count: Record<string, number> = {};
  const again: Record<string, number> = {};
  for (let i = 0; i < 200; i += 1) {
    for (const what of ['task', 'project'] as const) {
      const id = crypto.randomUUID();
      const make = (userId: string): Promise<unknown> =>
        what === 'task' ? tasks.create({ ...t, userId, id } as never) : projects.create({ userId, id, name: 'p', color: 'blue' } as never);
      const results = await Promise.allSettled([make(A), make(B)]);
      const key = `${what}: ${results.map(kind).sort().join(' + ')}`;
      count[key] = (count[key] ?? 0) + 1;
      const lost = results.findIndex((r) => r.status === 'rejected');
      const [retry] = await Promise.allSettled([make(lost === 0 ? A : B)]);
      const k2 = `${what} retry of loser: ${kind(retry as PromiseSettledResult<unknown>)}`;
      again[k2] = (again[k2] ?? 0) + 1;
    }
  }
  console.log('RESULT', JSON.stringify({ count, again }));
}, 60000);
