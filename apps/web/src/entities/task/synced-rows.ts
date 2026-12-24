import type { SyncAppliedReceipt, SyncConfig } from '@tanstack/react-db';

type Row = { id: string };
type Sink<T extends Row> = Pick<Parameters<SyncConfig<T, string>['sync']>[0], 'begin' | 'write' | 'commit'>;
type Write<T extends Row> = Parameters<Sink<T>['write']>[0];

export type Stamped<T> = { row: T; stamp: number };
export type StampedId = { id: string; stamp: number };

const refOf = <T extends Row>({ row, stamp }: Stamped<T>): StampedId => ({ id: row.id, stamp });

export function createSyncedRows<T extends Row>() {
  let sink: Sink<T> | undefined;
  const present = new Map<string, T>();
  const heard = new Map<string, number>();

  const heardStamp = (id: string): number => heard.get(id) ?? -1;
  const isNewer = ({ id, stamp }: StampedId): boolean => stamp > heardStamp(id);
  const isUnchanged = ({ id, stamp }: StampedId): boolean => present.has(id) && stamp === heardStamp(id);
  const isOutdated = (ref: StampedId): boolean => ref.stamp < heardStamp(ref.id) || isUnchanged(ref);

  function hear(refs: readonly StampedId[]): void {
    for (const { id, stamp } of refs) heard.set(id, stamp);
  }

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

  function put({ row }: Stamped<T>): Write<T> {
    const type = present.has(row.id) ? 'update' : 'insert';
    present.set(row.id, row);
    return { type, value: row };
  }

  function takeIn(rows: readonly Stamped<T>[], acceptsNew: (row: T) => boolean = () => true): Write<T>[] {
    const current = rows.filter((stamped) => !isOutdated(refOf(stamped)));
    hear(current.map(refOf));
    return current.filter(({ row }) => present.has(row.id) || acceptsNew(row)).map(put);
  }

  function takeOut(refs: readonly StampedId[]): Write<T>[] {
    return refs.filter(({ id }) => present.delete(id)).map(({ id }) => ({ type: 'delete', key: id }));
  }

  return {
    refs: (matches: (row: T) => boolean = () => true): StampedId[] =>
      [...present.values()].filter(matches).map(({ id }) => ({ id, stamp: heardStamp(id) })),
    attach(next: Sink<T>, seed: readonly Stamped<T>[] = []): void {
      sink = next;
      hear(seed.map(refOf));
      commit(next, seed.map(put), { snapshot: true });
    },
    detach(): void {
      sink = undefined;
      present.clear();
      heard.clear();
    },
    async apply(rows: readonly Stamped<T>[], acceptsNew?: (row: T) => boolean): Promise<void> {
      if (sink) await commitChanges(sink, takeIn(rows, acceptsNew));
    },
    applyWithSave(rows: readonly Stamped<T>[]): void {
      if (sink) commit(sink, takeIn(rows));
    },
    async showHeld(): Promise<void> {
      if (sink) await commitNow(sink, []);
    },
    async remove(refs: readonly StampedId[]): Promise<void> {
      if (!sink) return;
      const newer = refs.filter(isNewer);
      hear(newer);
      await commitChanges(sink, takeOut(newer));
    },
    async forget(refs: readonly StampedId[]): Promise<void> {
      if (!sink) return;
      await commitChanges(sink, takeOut(refs.filter(isUnchanged)));
    },
  };
}
