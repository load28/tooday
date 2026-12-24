import { createCollection, createLiveQueryCollection, eq, localOnlyCollectionOptions } from '@tanstack/react-db';
import { createMemoryHistory } from '@tanstack/react-router';
import { it } from 'vitest';

type Row = { id: number; projectId: string; done: boolean; note?: string | null };
const log = (...parts: unknown[]) => console.log('##', ...parts.map((part) => JSON.stringify(part)));

it('probe', async () => {
  log('draws', [Math.random(), Math.random()]);
  const history = createMemoryHistory({ initialEntries: ['/a'] });
  const keys = [history.location.state.__TSR_key];
  for (const path of ['/b', '/c']) {
    history.push(path);
    keys.push(history.location.state.__TSR_key);
  }
  log('history keys', keys);
  const rows = createCollection(
    localOnlyCollectionOptions({
      id: 'rows',
      getKey: (row: Row) => row.id,
      initialData: [
        { id: 1, projectId: 'p', done: true },
        { id: 2, projectId: 'p', done: false },
      ] as Row[],
    }),
  );
  const projects = createCollection(
    localOnlyCollectionOptions({ id: 'projects', getKey: (row: { id: string; on: boolean }) => row.id, initialData: [{ id: 'p', on: true }] }),
  );
  const distinct = createLiveQueryCollection({ startSync: true, query: (q) => q.from({ r: rows }).select(({ r }) => ({ done: r.done })).distinct() });
  const joined = createLiveQueryCollection({
    startSync: true,
    query: (q) =>
      q
        .from({ r: rows })
        .innerJoin({ p: projects }, ({ r, p }) => eq(r.projectId, p.id))
        .select(({ r, p }) => ({ id: r.id, done: r.done, on: p.on })),
  });
  await distinct.preload();
  await joined.preload();
  const seen = () => joined.toArray.map(({ id, done, on }) => [id, done, on]);
  log('distinct', distinct.toArray.map(({ done }) => done));
  log('join', seen());
  rows.update(1, (row) => {
    row.done = false;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  log('join after row toggle (1 is false)', seen());
  projects.update('p', (row) => {
    row.on = false;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  log('join after project toggle (all on=false)', seen());
  log('distinct after toggle', distinct.toArray.map(({ done }) => done));
});
