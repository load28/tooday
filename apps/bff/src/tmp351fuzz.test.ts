import { expect, it } from 'bun:test';
import {
  InMemoryProjectStore,
  InMemoryTaskDatabase,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
  InMemoryTombstonePruner,
} from '#bff/modules/task/adapters/memory';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import { testDatabase } from '#bff/platform/db/testing';
import { DomainError } from '#bff/platform/errors';

const id = (kind: string, n: number) => `00000000-0000-7000-${kind}-00000000000${n}`;
const USERS = [id('8000', 1), id('8000', 2)];
const PROJECTS = [1, 2, 3, 4, 5].map((n) => id('9000', n));
const TASKS = [1, 2, 3, 4, 5, 6, 7].map((n) => id('a000', n));
const QUOTA = 3;

function rng(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * n);
  };
}

const settle = async (run: () => Promise<unknown>) => {
  try {
    return { ok: await run() };
  } catch (error) {
    if (error instanceof DomainError) return { domain: error.message };
    const message = error instanceof Error ? error.message : String(error);
    return { rejected: message.includes('violates foreign key constraint') ? 'fk' : message };
  }
};

it('fuzz', async () => {
  const seen: Record<string, number> = {};
  const seeds = Number(process.env.SEEDS ?? 400);
  for (let seed = 1; seed <= seeds; seed += 1) {
    const pick = rng(seed * 7919);
    const db = await testDatabase();
    const mem = new InMemoryTaskDatabase();
    for (const user of USERS) await db.insertInto('users').values({ id: user, email: `${user}@x.app`, name: 'n', password_hash: 'x' }).execute();
    const pairs = [
      {
        projects: new InMemoryProjectStore(mem, QUOTA), tasks: new InMemoryTaskStore(mem, QUOTA), sync: new InMemoryTaskSyncReader(mem), pruner: new InMemoryTombstonePruner(mem),
        bury: async (p: string) => { const row = mem.tables.projects.get(p); if (row && row.deletedAt === null) Object.assign(row, { deletedAt: Date.now() - 1000 }); },
      },
      {
        projects: new SqlProjectStore(db, QUOTA), tasks: new SqlTaskStore(db, QUOTA), sync: new SqlTaskSyncReader(db), pruner: new SqlTombstonePruner(db),
        bury: async (p: string) => { await db.updateTable('projects').set({ deleted_at: new Date(Date.now() - 1000) }).where('id', '=', p).where('deleted_at', 'is', null).execute(); },
      },
    ] as const;
    const log: unknown[] = [];
    for (let step = 0; step < 40; step += 1) {
      const user = USERS[pick(2)] as string;
      const task = TASKS[pick(TASKS.length)] as string;
      const project = PROJECTS[pick(PROJECTS.length)] as string;
      const projectId = pick(4) === 0 ? null : project;
      const kind = pick(12);
      const fields = { title: `t${step}`, date: '2026-07-04', startAt: '09:00', durationMin: 30 };
      const patch = [{ projectId }, { projectId, title: 'x' }, { title: 'y' }, { projectId: undefined, status: 'done' as const }][pick(4)] as { projectId?: string | null };
      const act = (s: (typeof pairs)[number]) =>
        settle(async () => {
          if (kind < 2) return (await s.projects.create({ userId: user, id: project, name: 'p', color: 'blue' }));
          if (kind < 6) return s.tasks.create({ userId: user, id: task, projectId, ...fields });
          if (kind < 9) return s.tasks.update({ userId: user, id: task, patch });
          if (kind === 9) return s.tasks.remove({ userId: user, id: task });
          if (kind === 10) return s.bury(project);
          return s.pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 });
        });
      const [a, b] = [await act(pairs[0]), await act(pairs[1])];
      log.push({ kind, user, task, projectId, project, patch, a, b });
      const tag = `${kind < 2 ? 'project' : kind < 6 ? 'create' : kind < 9 ? 'update' : kind === 9 ? 'remove' : kind === 10 ? 'bury' : 'prune'}:${'ok' in a ? 'ok' : 'domain' in a ? a.domain : a.rejected}`;
      seen[tag] = (seen[tag] ?? 0) + 1;
      if (!Bun.deepEquals(a, b)) { console.log('DIFF', seed, JSON.stringify(log.slice(-12), null, 1)); expect(a).toEqual(b); }
      for (const userId of USERS) {
        const [x, y] = [await pairs[0].sync.changes({ userId, cursor: 0 }), await pairs[1].sync.changes({ userId, cursor: 0 })];
        const order = (c: typeof x) => ({ ...c, tasks: [...c.tasks].sort((p, q) => p.id.localeCompare(q.id)), projects: [...c.projects].sort((p, q) => p.id.localeCompare(q.id)) });
        if (!Bun.deepEquals(order(x), order(y))) { console.log('DIFF state', seed, step, JSON.stringify(log.slice(-12), null, 1)); expect(order(x)).toEqual(order(y)); }
      }
    }
  }
  console.log('## seen', JSON.stringify(seen));
}, 900_000);
