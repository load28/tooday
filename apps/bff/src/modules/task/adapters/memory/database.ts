import type { Project, Task } from '@tooday/shared';
import type { ChangeWindow } from '#bff/modules/task/adapters/change-window';

export interface RowColumns {
  id: string;
  userId: string;
  position: string;
  syncSeq: number;
  deletedAt: number | null;
}

export type ProjectRow = Project & RowColumns;
export type TaskRow = Task & RowColumns;

export interface TableRows {
  projects: ProjectRow;
  tasks: TaskRow;
}

type Tables = { readonly [Table in keyof TableRows]: Map<string, TableRows[Table]> };

export class InMemoryTaskDatabase {
  readonly tables: Tables = { projects: new Map(), tasks: new Map() };
  private readonly syncSeqs = new Map<string, number>();
  private readonly prunedSeqs = new Map<string, number>();

  issueSyncSeq(userId: string): number {
    const seq = this.currentSyncSeq(userId) + 1;
    this.syncSeqs.set(userId, seq);
    return seq;
  }

  currentSyncSeq(userId: string): number {
    return this.syncSeqs.get(userId) ?? 0;
  }

  raisePrunedSyncSeq(userId: string, seq: number): void {
    this.prunedSeqs.set(userId, Math.max(this.prunedSyncSeq(userId), seq));
  }

  prunedSyncSeq(userId: string): number {
    return this.prunedSeqs.get(userId) ?? 0;
  }
}

export function liveRowsOf<Row extends RowColumns>(rows: ReadonlyMap<string, Row>, userId: string): Row[] {
  return [...rows.values()].filter((row) => row.userId === userId && row.deletedAt === null);
}

export function findLiveRow<Row extends RowColumns>(
  rows: ReadonlyMap<string, Row>,
  { userId, id }: { userId: string; id: string },
): Row | undefined {
  const row = rows.get(id);
  return row?.userId === userId && row.deletedAt === null ? row : undefined;
}

export function changedRowsIn<Row extends RowColumns>(
  rows: ReadonlyMap<string, Row>,
  { userId, cursor, upTo }: ChangeWindow,
): Row[] {
  return [...rows.values()]
    .filter((row) => row.userId === userId && row.syncSeq > cursor && row.syncSeq <= upTo)
    .sort((a, b) => a.syncSeq - b.syncSeq);
}
