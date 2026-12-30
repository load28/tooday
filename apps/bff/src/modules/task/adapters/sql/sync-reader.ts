import type { Task, TaskScope } from '@tooday/shared';
import type { Kysely, Transaction } from 'kysely';
import { SqlProjectReader } from '#bff/modules/task/adapters/sql/projects';
import { SqlTaskReader } from '#bff/modules/task/adapters/sql/tasks';
import type { ListChangesInput, ListTasksRangeInput, TaskSyncReader } from '#bff/modules/task/ports';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { currentSyncSeq, isSyncCursorExpired, syncPageEnd, syncSeqs } from '#bff/platform/db/sync';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

async function nextChangeSeqs(
  trx: Transaction<DatabaseSchema>,
  { userId, cursor, count }: { userId: string; cursor: number; count: number },
): Promise<number[]> {
  const seqsAfter = (table: 'tasks' | 'projects') =>
    trx
      .selectFrom(table)
      .select('sync_seq')
      .distinct()
      .where('user_id', '=', userId)
      .where('sync_seq', '>', cursor)
      .orderBy('sync_seq')
      .limit(count)
      .execute();
  const rows = [...(await seqsAfter('tasks')), ...(await seqsAfter('projects'))];
  return rows.map((row) => row.sync_seq);
}

/** 커서가 데이터보다 앞서는 것을 막기 위해 하나의 REPEATABLE READ 연결을 사용한다. */
export class SqlTaskSyncReader implements TaskSyncReader {
  constructor(private readonly db: Kysely<DatabaseSchema>) {}

  private inOneSnapshot<T>(read: (trx: Transaction<DatabaseSchema>) => Promise<T>): Promise<T> {
    return this.db.transaction().setIsolationLevel('repeatable read').execute(read);
  }

  snapshot({ userId, scope }: { userId: string; scope: TaskScope }) {
    return this.inOneSnapshot(async (trx) => {
      const store = new SqlTaskReader(trx);
      let tasks: Task[] = [];
      if (scope.kind === 'range') tasks = await store.listRange({ userId, ...scope });
      if (scope.kind === 'project') tasks = await store.listByProject({ userId, projectId: scope.projectId });
      if (scope.kind === 'task') {
        const task = await store.findById({ userId, id: scope.id });
        if (task) tasks = [task];
      }
      const projects = await new SqlProjectReader(trx).listByUser(userId);
      const cursor = await currentSyncSeq(trx, userId);
      return { tasks, projects, cursor };
    });
  }

  range(input: ListTasksRangeInput) {
    return this.inOneSnapshot(async (trx) => {
      const tasks = await new SqlTaskReader(trx).listRange(input);
      const projects = await new SqlProjectReader(trx).listByUser(input.userId);
      const cursor = await currentSyncSeq(trx, input.userId);
      return { tasks, projects, cursor };
    });
  }

  changes({ userId, cursor, limit }: ListChangesInput) {
    return this.inOneSnapshot(async (trx) => {
      // 같은 스냅샷에서 정리 seq를 먼저 본다 — 정리 배치는 삭제와 seq 갱신을 한 트랜잭션으로 한다
      const { currentSeq, prunedSeq } = await syncSeqs(trx, userId);
      if (isSyncCursorExpired(cursor, prunedSeq)) {
        throw new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED);
      }
      if (cursor >= currentSeq) return { tasks: [], projects: [], cursor: currentSeq, hasMore: false };
      const pageStart = Math.max(cursor, prunedSeq);
      const fitsInPage = limit === undefined || currentSeq - pageStart <= limit;
      const pageEnd = fitsInPage
        ? undefined
        : syncPageEnd(await nextChangeSeqs(trx, { userId, cursor: pageStart, count: limit + 1 }), limit);
      const window = { userId, cursor, upTo: pageEnd ?? currentSeq };
      const tasks = await new SqlTaskReader(trx).changesSince(window);
      const projects = await new SqlProjectReader(trx).changesSince(window);
      return { tasks, projects, cursor: window.upTo, hasMore: pageEnd !== undefined };
    });
  }
}
