import type { SyncConfig } from '@tanstack/react-db';

type Row = { id: string };
type Sink<T extends Row> = Pick<Parameters<SyncConfig<T, string>['sync']>[0], 'begin' | 'write' | 'commit'>;
type Write<T extends Row> = Parameters<Sink<T>['write']>[0];

export type Stamped<T> = { row: T; stamp: number };
export type StampedId = { id: string; stamp: number };

export function createSyncedRows<T extends Row>() {
  let sink: Sink<T> | undefined;
  const present = new Set<string>();
  const stamps = new Map<string, number>();

  const isNewer = ({ id, stamp }: StampedId): boolean => stamp > (stamps.get(id) ?? -1);

  function commit(writes: readonly Write<T>[]) {
    if (!sink || writes.length === 0) return;
    sink.begin();
    for (const write of writes) sink.write(write);
    return sink.commit();
  }

  function put({ row, stamp }: Stamped<T>): Write<T> {
    const type = present.has(row.id) ? 'update' : 'insert';
    present.add(row.id);
    stamps.set(row.id, stamp);
    return { type, value: row };
  }

  function takeOut(ids: readonly string[]): Write<T>[] {
    return ids.filter((id) => present.delete(id)).map((id) => ({ type: 'delete', key: id }));
  }

  return {
    has: (id: string): boolean => present.has(id),
    ids: (): string[] => [...present],
    attach(next: Sink<T>, seed: readonly Stamped<T>[] = []): void {
      sink = next;
      next.begin({ snapshot: true });
      for (const row of seed) next.write(put(row));
      next.commit();
    },
    detach(): void {
      sink = undefined;
      present.clear();
      stamps.clear();
    },
    async apply(rows: readonly Stamped<T>[]): Promise<void> {
      if (!sink) return;
      await commit(rows.filter(({ row, stamp }) => isNewer({ id: row.id, stamp })).map(put));
    },
    async remove(refs: readonly StampedId[]): Promise<void> {
      if (!sink) return;
      const newer = refs.filter(isNewer);
      for (const { id, stamp } of newer) stamps.set(id, stamp);
      await commit(takeOut(newer.map(({ id }) => id)));
    },
    async forget(ids: readonly string[]): Promise<void> {
      const held = ids.filter((id) => present.has(id));
      for (const id of held) stamps.delete(id);
      await commit(takeOut(held));
    },
  };
}
