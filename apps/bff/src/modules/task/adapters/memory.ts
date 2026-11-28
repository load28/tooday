import type {
  CreateProjectInput,
  CreateTaskInput,
  ListChangesInput,
  ListOverdueInput,
  ListTasksByProjectInput,
  ListTasksForInsightsInput,
  ListTasksRangeInput,
  OverdueTasks,
  ProjectStore,
  ProjectTaskCounts,
  TaskRefInput,
  TaskStore,
  TaskSyncReader,
  UpdateTaskInput,
} from '@bff/modules/task/ports';
import { DEFAULT_USER_QUOTAS } from '@bff/platform/config';
import { DOMAIN_ERROR_CODES, DomainError } from '@bff/platform/errors';
import { newId } from '@bff/platform/ids';
import { orderKeyAfter } from '@bff/platform/ordering';
import type { Project, ProjectChange, Task, TaskChange, TaskScope } from '@tooday/shared';

/** 유저별 단조증가 seq — SQL 구현의 sync_counters에 대응. 두 스토어가 하나를 공유해야 한다 */
export class InMemorySyncCounter {
  private readonly seqs = new Map<string, number>();

  next(userId: string): number {
    const next = (this.seqs.get(userId) ?? 0) + 1;
    this.seqs.set(userId, next);
    return next;
  }

  current(userId: string): number {
    return this.seqs.get(userId) ?? 0;
  }
}

interface ProjectRecord extends Project {
  userId: string;
  position: string;
  syncSeq: number;
  deleted: boolean;
}

interface TaskRecord extends Task {
  userId: string;
  position: string;
  syncSeq: number;
  deleted: boolean;
}

function toProject({ id, name, color }: ProjectRecord): Project {
  return { id, name, color };
}

function toTask({ userId: _u, position: _p, syncSeq: _s, deleted: _d, ...task }: TaskRecord): Task {
  return task;
}

function byPosition(a: { position: string; id: string }, b: { position: string; id: string }): number {
  return a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1;
}

function bySyncSeq(a: { syncSeq: number }, b: { syncSeq: number }): number {
  return a.syncSeq - b.syncSeq;
}

/** 사용자별 쿼터 검사(T051 C) — SQL 어댑터와 같은 규칙: 삭제되지 않은 행 수가 quota 이상이면 거부 */
function assertBelowQuota(records: Iterable<{ userId: string; deleted: boolean }>, userId: string, quota: number): void {
  let active = 0;
  for (const record of records) {
    if (record.userId === userId && !record.deleted) active += 1;
  }
  if (active >= quota) {
    throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);
  }
}

export class InMemoryProjectStore implements ProjectStore {
  private readonly byId = new Map<string, ProjectRecord>();

  constructor(
    private readonly counter: InMemorySyncCounter,
    private readonly quota: number = DEFAULT_USER_QUOTAS.projectsPerUser,
  ) {}

  private lastPosition(userId: string): string | null {
    let last: string | null = null;
    for (const record of this.byId.values()) {
      if (record.userId === userId && (last === null || record.position > last)) last = record.position;
    }
    return last;
  }

  async listByUser(userId: string): Promise<Project[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && !record.deleted)
      .sort(byPosition)
      .map(toProject);
  }

  async findById({ userId, id }: { userId: string; id: string }): Promise<Project | null> {
    const record = this.byId.get(id);
    return record && record.userId === userId && !record.deleted ? toProject(record) : null;
  }

  async create({ userId, name, color }: CreateProjectInput): Promise<Project> {
    assertBelowQuota(this.byId.values(), userId, this.quota);
    const record: ProjectRecord = {
      id: newId(),
      userId,
      name,
      color,
      position: orderKeyAfter(this.lastPosition(userId)),
      syncSeq: this.counter.next(userId),
      deleted: false,
    };
    this.byId.set(record.id, record);
    return toProject(record);
  }

  async changesSince({ userId, cursor }: ListChangesInput): Promise<ProjectChange[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && record.syncSeq > cursor)
      .sort(bySyncSeq)
      .map((record) => ({ ...toProject(record), syncSeq: record.syncSeq, deleted: record.deleted }));
  }
}

export class InMemoryTaskStore implements TaskStore {
  private readonly byId = new Map<string, TaskRecord>();

  constructor(
    private readonly counter: InMemorySyncCounter,
    private readonly quota: number = DEFAULT_USER_QUOTAS.tasksPerUser,
  ) {}

  private lastPosition(userId: string): string | null {
    let last: string | null = null;
    for (const record of this.byId.values()) {
      if (record.userId === userId && (last === null || record.position > last)) last = record.position;
    }
    return last;
  }

  async listRange({ userId, from, to }: ListTasksRangeInput): Promise<Task[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && !record.deleted && record.date >= from && record.date <= to)
      .sort((a, b) => a.date.localeCompare(b.date) || a.startAt.localeCompare(b.startAt))
      .map(toTask);
  }

  async findById({ userId, id }: TaskRefInput): Promise<Task | null> {
    const record = this.byId.get(id);
    return record && record.userId === userId && !record.deleted ? toTask(record) : null;
  }

  async listByProject({ userId, projectId }: ListTasksByProjectInput): Promise<Task[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && !record.deleted && record.projectId === projectId)
      .sort((a, b) => a.date.localeCompare(b.date) || a.startAt.localeCompare(b.startAt))
      .map(toTask);
  }

  async countsByProject(userId: string): Promise<ProjectTaskCounts[]> {
    const counts = new Map<string, ProjectTaskCounts>();
    for (const record of this.byId.values()) {
      if (record.userId !== userId || record.deleted || record.projectId === null) continue;
      const entry = counts.get(record.projectId) ?? { projectId: record.projectId, total: 0, done: 0 };
      entry.total += 1;
      if (record.status === 'done') entry.done += 1;
      counts.set(record.projectId, entry);
    }
    return [...counts.values()];
  }

  async listForInsights({ userId, from, to }: ListTasksForInsightsInput): Promise<Task[]> {
    return this.listRange({ userId, from, to });
  }

  async listOverdue({ userId, before, limit }: ListOverdueInput): Promise<OverdueTasks> {
    const overdue = [...this.byId.values()]
      .filter((record) => record.userId === userId && !record.deleted && record.date < before && record.status !== 'done')
      .sort((a, b) => a.date.localeCompare(b.date) || a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id))
      .map(toTask);
    return { tasks: overdue.slice(0, limit), count: overdue.length };
  }

  async create({ userId, title, projectId, date, startAt, durationMin }: CreateTaskInput): Promise<Task> {
    assertBelowQuota(this.byId.values(), userId, this.quota);
    const record: TaskRecord = {
      id: newId(),
      userId,
      projectId,
      title,
      date,
      startAt,
      durationMin,
      status: 'todo',
      version: 1,
      position: orderKeyAfter(this.lastPosition(userId)),
      syncSeq: this.counter.next(userId),
      deleted: false,
    };
    this.byId.set(record.id, record);
    return toTask(record);
  }

  async update({ userId, id, patch }: UpdateTaskInput): Promise<Task | null> {
    const record = this.byId.get(id);
    if (!record || record.userId !== userId || record.deleted) return null;
    if (patch.title !== undefined) record.title = patch.title;
    if (patch.projectId !== undefined) record.projectId = patch.projectId;
    if (patch.date !== undefined) record.date = patch.date;
    if (patch.startAt !== undefined) record.startAt = patch.startAt;
    if (patch.durationMin !== undefined) record.durationMin = patch.durationMin;
    if (patch.status !== undefined) record.status = patch.status;
    record.version += 1;
    record.syncSeq = this.counter.next(userId);
    return toTask(record);
  }

  async remove({ userId, id }: TaskRefInput): Promise<boolean> {
    const record = this.byId.get(id);
    if (!record || record.userId !== userId || record.deleted) return false;
    record.deleted = true;
    record.version += 1;
    record.syncSeq = this.counter.next(userId);
    return true;
  }

  async changesSince({ userId, cursor }: ListChangesInput): Promise<TaskChange[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && record.syncSeq > cursor)
      .sort(bySyncSeq)
      .map((record) => ({ ...toTask(record), syncSeq: record.syncSeq, deleted: record.deleted }));
  }

  async syncCursor(userId: string): Promise<number> {
    return this.counter.current(userId);
  }
}

/** 메모리 스토어는 첫 await 전에 배열을 복사한다. 세 읽기를 같은 JS 턴에서 시작한다. */
export class InMemoryTaskSyncReader implements TaskSyncReader {
  constructor(
    private readonly tasks: InMemoryTaskStore,
    private readonly projects: InMemoryProjectStore,
  ) {}

  async snapshot({ userId, scope }: { userId: string; scope: TaskScope }) {
    // findById 역시 호출 즉시 복사한다. await를 사이에 넣지 않는다.
    const taskRead =
      scope.kind === 'range'
        ? this.tasks.listRange({ userId, ...scope })
        : scope.kind === 'project'
          ? this.tasks.listByProject({ userId, projectId: scope.projectId })
          : scope.kind === 'task'
            ? this.tasks.findById({ userId, id: scope.id }).then((task) => (task ? [task] : []))
            : Promise.resolve([]);
    const [tasks, projects, cursor] = await Promise.all([
      taskRead,
      this.projects.listByUser(userId),
      this.tasks.syncCursor(userId),
    ]);
    return { tasks, projects, cursor };
  }

  async range(input: ListTasksRangeInput) {
    const [tasks, projects, cursor] = await Promise.all([
      this.tasks.listRange(input),
      this.projects.listByUser(input.userId),
      this.tasks.syncCursor(input.userId),
    ]);
    return { tasks, projects, cursor };
  }

  async changes(input: ListChangesInput) {
    const [tasks, projects, cursor] = await Promise.all([
      this.tasks.changesSince(input),
      this.projects.changesSince(input),
      this.tasks.syncCursor(input.userId),
    ]);
    return { tasks, projects, cursor };
  }
}
