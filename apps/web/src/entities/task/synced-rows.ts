import type { SyncAppliedReceipt, SyncConfig } from '@tanstack/react-db';

type Row = { id: string };
type Sink<T extends Row> = Pick<Parameters<SyncConfig<T, string>['sync']>[0], 'begin' | 'write' | 'commit'>;
type Write<T extends Row> = Parameters<Sink<T>['write']>[0];

export type Stamped<T> = { row: T; stamp: number };
export type StampedId = { id: string; stamp: number };

export function createSyncedRows<T extends Row>() {
  let sink: Sink<T> | undefined;
  const present = new Map<string, T>();
  const stamps = new Map<string, number>();

  const isNewer = ({ id, stamp }: StampedId): boolean => stamp > (stamps.get(id) ?? -1);
  const isUnchanged = ({ id, stamp }: StampedId): boolean => present.has(id) && stamps.get(id) === stamp;

  function commit(target: Sink<T>, writes: readonly Write<T>[], options?: { snapshot: true }): SyncAppliedReceipt {
    target.begin(options);
    for (const write of writes) target.write(write);
    return target.commit();
  }

  const allRows = (): Write<T>[] => [...present.values()].map((value) => ({ type: 'insert', value }));

  function commitNow(target: Sink<T>, writes: readonly Write<T>[]): SyncAppliedReceipt {
    return commit(target, writes) === true || commit(target, allRows(), { snapshot: true });
  }

  function commitChanges(target: Sink<T>, writes: readonly Write<T>[]): SyncAppliedReceipt {
    return writes.length === 0 || commitNow(target, writes);
  }

  function put({ row, stamp }: Stamped<T>): Write<T> {
    const type = present.has(row.id) ? 'update' : 'insert';
    present.set(row.id, row);
    stamps.set(row.id, stamp);
    return { type, value: row };
  }

  const putNewer = (rows: readonly Stamped<T>[]): Write<T>[] =>
    rows.filter(({ row, stamp }) => isNewer({ id: row.id, stamp })).map(put);

  function takeOut(ids: readonly string[]): Write<T>[] {
    return ids.filter((id) => present.delete(id)).map((id) => ({ type: 'delete', key: id }));
  }

  return {
    has: (id: string): boolean => present.has(id),
    refs: (matches: (row: T) => boolean = () => true): StampedId[] =>
      [...present.values()].filter(matches).map(({ id }) => ({ id, stamp: stamps.get(id) ?? -1 })),
    attach(next: Sink<T>, seed: readonly Stamped<T>[] = []): void {
      sink = next;
      commit(next, seed.map(put), { snapshot: true });
    },
    detach(): void {
      sink = undefined;
      present.clear();
      stamps.clear();
    },
    async apply(rows: readonly Stamped<T>[]): Promise<void> {
      if (sink) await commitChanges(sink, putNewer(rows));
    },
    applyWithSave(rows: readonly Stamped<T>[]): void {
      if (sink) commit(sink, putNewer(rows));
    },
    async showHeld(): Promise<void> {
      if (sink) await commitNow(sink, []);
    },
    async remove(refs: readonly StampedId[]): Promise<void> {
      if (!sink) return;
      const newer = refs.filter(isNewer);
      for (const { id, stamp } of newer) stamps.set(id, stamp);
      await commitChanges(sink, takeOut(newer.map(({ id }) => id)));
    },
    async forget(refs: readonly StampedId[]): Promise<void> {
      if (!sink) return;
      const unchanged = refs.filter(isUnchanged).map(({ id }) => id);
      for (const id of unchanged) stamps.delete(id);
      await commitChanges(sink, takeOut(unchanged));
    },
  };
}
