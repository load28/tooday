import type { Task, TaskChange, TaskPatch } from '@tooday/shared';
import type { ChangeWindow } from '#bff/modules/task/adapters/change-window';
import { createRow } from '#bff/modules/task/adapters/memory/create-row';
import {
  changedRowsIn,
  findLiveRow,
  type InMemoryTaskDatabase,
  liveRowsOf,
  type TaskRow,
} from '#bff/modules/task/adapters/memory/database';
import type {
  CreateTaskInput,
  ListOverdueInput,
  ListTasksByProjectInput,
  ListTasksRangeInput,
  OverdueTasks,
  ProjectTaskCounts,
  TaskRefInput,
  TaskStore,
  UpdateTaskInput,
} from '#bff/modules/task/ports';
import type { UserQuotas } from '#bff/platform/config/limits';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

const TASK_PATCH_FIELDS: { [K in keyof TaskPatch]-?: (patch: TaskPatch) => Partial<Task> } = {
  title: ({ title }) => (title === undefined ? {} : { title }),
  projectId: ({ projectId }) => (projectId === undefined ? {} : { projectId }),
  date: ({ date }) => (date === undefined ? {} : { date }),
  startAt: ({ startAt }) => (startAt === undefined ? {} : { startAt }),
  durationMin: ({ durationMin }) => (durationMin === undefined ? {} : { durationMin }),
  status: ({ status }) => (status === undefined ? {} : { status }),
};

function toTaskFields(patch: TaskPatch): Partial<Task> {
  return Object.values(TASK_PATCH_FIELDS).reduce<Partial<Task>>((fields, toFields) => Object.assign(fields, toFields(patch)), {});
}

function toTask({ userId: _u, position: _p, syncSeq: _s, deletedAt: _d, ...task }: TaskRow): Task {
  return task;
}

function byDateAndStartAt(a: TaskRow, b: TaskRow): number {
  return a.date.localeCompare(b.date) || a.startAt.localeCompare(b.startAt);
}

function assertOwnProject(
  db: InMemoryTaskDatabase,
  { userId, projectId }: { userId: string; projectId: string | null | undefined },
): void {
  if (projectId === null || projectId === undefined) return;
  if (db.tables.projects.get(projectId)?.userId !== userId) {
    throw new Error('task violates foreign key constraint "tasks_user_id_project_id_fkey"');
  }
}

export class InMemoryTaskReader {
  constructor(protected readonly db: InMemoryTaskDatabase) {}

  async listRange({ userId, from, to }: ListTasksRangeInput): Promise<Task[]> {
    return liveRowsOf(this.db.tables.tasks, userId)
      .filter((row) => row.date >= from && row.date <= to)
      .sort(byDateAndStartAt)
      .map(toTask);
  }

  async findById(ref: TaskRefInput): Promise<Task | null> {
    const row = findLiveRow(this.db.tables.tasks, ref);
    return row ? toTask(row) : null;
  }

  async listByProject({ userId, projectId }: ListTasksByProjectInput): Promise<Task[]> {
    return liveRowsOf(this.db.tables.tasks, userId)
      .filter((row) => row.projectId === projectId)
      .sort(byDateAndStartAt)
      .map(toTask);
  }

  async countsByProject(userId: string): Promise<ProjectTaskCounts[]> {
    const counts = new Map<string, ProjectTaskCounts>();
    for (const { projectId, status } of liveRowsOf(this.db.tables.tasks, userId)) {
      if (projectId === null) continue;
      const entry = counts.get(projectId) ?? { projectId, total: 0, done: 0 };
      entry.total += 1;
      if (status === 'done') entry.done += 1;
      counts.set(projectId, entry);
    }
    return [...counts.values()];
  }

  async listOverdue({ userId, before, limit }: ListOverdueInput): Promise<OverdueTasks> {
    const overdue = liveRowsOf(this.db.tables.tasks, userId)
      .filter((row) => row.date < before && row.status !== 'done')
      .sort((a, b) => byDateAndStartAt(a, b) || a.id.localeCompare(b.id))
      .map(toTask);
    return { tasks: overdue.slice(0, limit), count: overdue.length };
  }

  async changesSince(window: ChangeWindow): Promise<TaskChange[]> {
    return changedRowsIn(this.db.tables.tasks, window).map((row) => ({
      ...toTask(row),
      syncSeq: row.syncSeq,
      deleted: row.deletedAt !== null,
    }));
  }
}

export class InMemoryTaskStore extends InMemoryTaskReader implements TaskStore {
  constructor(
    db: InMemoryTaskDatabase,
    private readonly quotas: Pick<UserQuotas, 'tasksPerUser'>,
  ) {
    super(db);
  }

  async create({ userId, id, title, projectId, date, startAt, durationMin }: CreateTaskInput): Promise<Task> {
    const row = createRow(this.db, {
      table: 'tasks',
      userId,
      id,
      quota: this.quotas.tasksPerUser,
      assertReferences: () => assertOwnProject(this.db, { userId, projectId }),
      toRow: (columns) => ({ ...columns, projectId, title, date, startAt, durationMin, status: 'todo', version: 1 }),
    });
    return toTask(row);
  }

  async update({ userId, id, patch }: UpdateTaskInput): Promise<Task> {
    const row = findLiveRow(this.db.tables.tasks, { userId, id });
    if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
    assertOwnProject(this.db, { userId, projectId: patch.projectId });
    Object.assign(row, toTaskFields(patch), { version: row.version + 1, syncSeq: this.db.issueSyncSeq(userId) });
    return toTask(row);
  }

  async remove({ userId, id }: TaskRefInput): Promise<void> {
    const row = this.db.tables.tasks.get(id);
    if (row?.userId !== userId) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
    if (row.deletedAt !== null) return;
    Object.assign(row, { deletedAt: Date.now(), version: row.version + 1, syncSeq: this.db.issueSyncSeq(userId) });
  }
}
