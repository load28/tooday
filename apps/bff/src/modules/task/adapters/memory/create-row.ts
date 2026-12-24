import {
  type InMemoryTaskDatabase,
  liveRowsOf,
  type RowColumns,
  type TableRows,
} from '#bff/modules/task/adapters/memory/database';
import { assertReplayable } from '#bff/modules/task/create-replay';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { newId } from '#bff/platform/ids';
import { orderKeyAfter } from '#bff/platform/ordering';

function lastPosition(rows: Iterable<RowColumns>, userId: string): string | null {
  let last: string | null = null;
  for (const { userId: owner, position } of rows) {
    if (owner === userId && (last === null || position > last)) last = position;
  }
  return last;
}

const NOT_FOUND = {
  tasks: DOMAIN_ERROR_CODES.TASK_NOT_FOUND,
  projects: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND,
} as const;

interface CreateRowInput<Table extends keyof TableRows> {
  table: Table;
  userId: string;
  id: string | undefined;
  quota: number;
  assertReferences?(): void;
  toRow(columns: RowColumns): TableRows[Table];
}

export function createRow<Table extends keyof TableRows>(
  db: InMemoryTaskDatabase,
  { table, userId, id, quota, assertReferences, toRow }: CreateRowInput<Table>,
): TableRows[Table] {
  const rows = db.tables[table];
  const existing = id === undefined ? undefined : rows.get(id);
  if (existing) {
    assertReplayable({ userId: existing.userId, deleted: existing.deletedAt !== null }, { userId, notFound: NOT_FOUND[table] });
    return existing;
  }
  if (liveRowsOf(rows, userId).length >= quota) throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);
  assertReferences?.();
  const created = toRow({
    id: id ?? newId(),
    userId,
    position: orderKeyAfter(lastPosition(rows.values(), userId)),
    syncSeq: db.issueSyncSeq(userId),
    deletedAt: null,
  });
  rows.set(created.id, created);
  return created;
}
