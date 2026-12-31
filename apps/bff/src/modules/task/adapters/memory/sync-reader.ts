import type { TaskScope } from '@tooday/shared';
import type { ChangeWindow } from '#bff/modules/task/adapters/change-window';
import { changedRowsIn, type InMemoryTaskDatabase } from '#bff/modules/task/adapters/memory/database';
import { InMemoryProjectReader } from '#bff/modules/task/adapters/memory/projects';
import { InMemoryTaskReader } from '#bff/modules/task/adapters/memory/tasks';
import { tasksInScope } from '#bff/modules/task/adapters/tasks-in-scope';
import type { ListChangesInput, TaskSyncReader } from '#bff/modules/task/ports';
import { isSyncCursorExpired, syncPageEnd } from '#bff/platform/db/sync';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

/** 메모리 스토어는 첫 await 전에 배열을 복사한다. 세 읽기를 같은 JS 턴에서 시작한다. */
export class InMemoryTaskSyncReader implements TaskSyncReader {
  private readonly tasks: InMemoryTaskReader;
  private readonly projects: InMemoryProjectReader;

  constructor(private readonly db: InMemoryTaskDatabase) {
    this.tasks = new InMemoryTaskReader(db);
    this.projects = new InMemoryProjectReader(db);
  }

  async snapshot({ userId, scope }: { userId: string; scope: TaskScope }) {
    const cursor = this.db.currentSyncSeq(userId);
    const [tasks, projects] = await Promise.all([
      tasksInScope(this.tasks, { userId, scope }),
      this.projects.listByUser(userId),
    ]);
    return { tasks, projects, cursor };
  }

  async changes({ userId, cursor, limit }: ListChangesInput) {
    const prunedSeq = this.db.prunedSyncSeq(userId);
    if (isSyncCursorExpired(cursor, prunedSeq)) {
      throw new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED);
    }
    const current = this.db.currentSyncSeq(userId);
    const unread = { userId, cursor: Math.max(cursor, prunedSeq), upTo: current };
    const pageEnd = limit === undefined ? undefined : syncPageEnd(this.changeSeqsIn(unread), limit);
    const window = { userId, cursor, upTo: pageEnd ?? current };
    const [tasks, projects] = await Promise.all([this.tasks.changesSince(window), this.projects.changesSince(window)]);
    return { tasks, projects, cursor: window.upTo, hasMore: pageEnd !== undefined };
  }

  private changeSeqsIn(window: ChangeWindow): number[] {
    const { tasks, projects } = this.db.tables;
    return [...changedRowsIn(tasks, window), ...changedRowsIn(projects, window)].map((row) => row.syncSeq);
  }
}
