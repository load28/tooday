import type { Project, ProjectChange, Task, TaskChange, TaskPatch, TaskScope } from '@tooday/shared';
import { assertReplayable } from '#bff/modules/task/create-replay';
import type {
  ChangeWindow,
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
  PruneTombstonesInput,
  PruneTombstonesResult,
  TaskRefInput,
  TaskStore,
  TaskSyncReader,
  TombstonePruner,
  UpdateTaskInput,
} from '#bff/modules/task/ports';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { isSyncCursorExpired, syncPageEnd } from '#bff/platform/db/sync';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { newId } from '#bff/platform/ids';
import { orderKeyAfter } from '#bff/platform/ordering';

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

  // --- tombstone 정리 (T052 C) — SQL의 users.sync_pruned_seq에 대응 ---
  private readonly pruned = new Map<string, number>();

  markPruned(userId: string, seq: number): void {
    this.pruned.set(userId, Math.max(this.pruned.get(userId) ?? 0, seq));
  }

  prunedSeq(userId: string): number {
    return this.pruned.get(userId) ?? 0;
  }
}

interface ProjectRecord extends Project {
  userId: string;
  position: string;
  syncSeq: number;
  deleted: boolean;
  /** 삭제 시각(ms) — tombstone 정리 기준 (T052 C) */
  deletedAt?: number;
}

interface TaskRecord extends Task {
  userId: string;
  position: string;
  syncSeq: number;
  deleted: boolean;
  /** 삭제 시각(ms) — tombstone 정리 기준 (T052 C) */
  deletedAt?: number;
}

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

/** 정리 대상 tombstone을 삭제 시각 순으로 최대 limit개 고른다 */
function pickTombstones<T extends { deleted: boolean; deletedAt?: number }>(
  records: Iterable<T>,
  { deletedBefore, limit }: PruneTombstonesInput,
): T[] {
  const cutoff = deletedBefore.getTime();
  return [...records]
    .filter((record) => record.deleted && record.deletedAt !== undefined && record.deletedAt < cutoff)
    .sort((a, b) => (a.deletedAt ?? 0) - (b.deletedAt ?? 0))
    .slice(0, limit);
}

function toProject({ id, name, color }: ProjectRecord): Project {
  return { id, name, color };
}

function toTask({ userId: _u, position: _p, syncSeq: _s, deleted: _d, deletedAt: _da, ...task }: TaskRecord): Task {
  return task;
}

function byPosition(a: { position: string; id: string }, b: { position: string; id: string }): number {
  return a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1;
}

function bySyncSeq(a: { syncSeq: number }, b: { syncSeq: number }): number {
  return a.syncSeq - b.syncSeq;
}

function byDateAndStartAt(a: { date: string; startAt: string }, b: { date: string; startAt: string }): number {
  return a.date.localeCompare(b.date) || a.startAt.localeCompare(b.startAt);
}

function lastPosition(records: Iterable<{ userId: string; position: string }>, userId: string): string | null {
  let last: string | null = null;
  for (const record of records) {
    if (record.userId === userId && (last === null || record.position > last)) last = record.position;
  }
  return last;
}

function findLiveRecord<T extends { userId: string; deleted: boolean }>(
  byId: ReadonlyMap<string, T>,
  { userId, id }: { userId: string; id: string },
): T | undefined {
  const record = byId.get(id);
  return record && record.userId === userId && !record.deleted ? record : undefined;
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

  async listByUser(userId: string): Promise<Project[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && !record.deleted)
      .sort(byPosition)
      .map(toProject);
  }

  async findById({ userId, id }: { userId: string; id: string }): Promise<Project | null> {
    const record = findLiveRecord(this.byId, { userId, id });
    return record ? toProject(record) : null;
  }

  async create({ userId, id, name, color }: CreateProjectInput): Promise<{ project: Project; syncSeq: number }> {
    const existing = id === undefined ? undefined : this.byId.get(id);
    if (existing) {
      assertReplayable(existing, { userId, notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND });
      return { project: toProject(existing), syncSeq: existing.syncSeq };
    }
    assertBelowQuota(this.byId.values(), userId, this.quota);
    const record: ProjectRecord = {
      id: id ?? newId(),
      userId,
      name,
      color,
      position: orderKeyAfter(lastPosition(this.byId.values(), userId)),
      syncSeq: this.counter.next(userId),
      deleted: false,
    };
    this.byId.set(record.id, record);
    return { project: toProject(record), syncSeq: record.syncSeq };
  }

  async changesSince({ userId, cursor, upTo }: ChangeWindow): Promise<ProjectChange[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && record.syncSeq > cursor && record.syncSeq <= upTo)
      .sort(bySyncSeq)
      .map((record) => ({ ...toProject(record), syncSeq: record.syncSeq, deleted: record.deleted }));
  }

  /** SQL과 같은 규칙 — referenced(살아 있는 태스크가 참조)인 프로젝트는 남긴다 */
  pruneTombstones(input: PruneTombstonesInput, referenced: (projectId: string) => boolean): number {
    const victims = pickTombstones(this.byId.values(), input).filter((record) => !referenced(record.id));
    for (const record of victims) {
      this.byId.delete(record.id);
      this.counter.markPruned(record.userId, record.syncSeq);
    }
    return victims.length;
  }
}

export class InMemoryTaskStore implements TaskStore {
  private readonly byId = new Map<string, TaskRecord>();

  constructor(
    private readonly counter: InMemorySyncCounter,
    private readonly quota: number = DEFAULT_USER_QUOTAS.tasksPerUser,
  ) {}

  async listRange({ userId, from, to }: ListTasksRangeInput): Promise<Task[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && !record.deleted && record.date >= from && record.date <= to)
      .sort(byDateAndStartAt)
      .map(toTask);
  }

  async findById({ userId, id }: TaskRefInput): Promise<Task | null> {
    const record = findLiveRecord(this.byId, { userId, id });
    return record ? toTask(record) : null;
  }

  async listByProject({ userId, projectId }: ListTasksByProjectInput): Promise<Task[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && !record.deleted && record.projectId === projectId)
      .sort(byDateAndStartAt)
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
      .sort((a, b) => byDateAndStartAt(a, b) || a.id.localeCompare(b.id))
      .map(toTask);
    return { tasks: overdue.slice(0, limit), count: overdue.length };
  }

  async create({ userId, id, title, projectId, date, startAt, durationMin }: CreateTaskInput): Promise<Task> {
    const existing = id === undefined ? undefined : this.byId.get(id);
    if (existing) {
      assertReplayable(existing, { userId, notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND });
      return toTask(existing);
    }
    assertBelowQuota(this.byId.values(), userId, this.quota);
    const record: TaskRecord = {
      id: id ?? newId(),
      userId,
      projectId,
      title,
      date,
      startAt,
      durationMin,
      status: 'todo',
      version: 1,
      position: orderKeyAfter(lastPosition(this.byId.values(), userId)),
      syncSeq: this.counter.next(userId),
      deleted: false,
    };
    this.byId.set(record.id, record);
    return toTask(record);
  }

  async update({ userId, id, patch }: UpdateTaskInput): Promise<Task> {
    const record = findLiveRecord(this.byId, { userId, id });
    if (!record) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
    Object.assign(record, toTaskFields(patch));
    record.version += 1;
    record.syncSeq = this.counter.next(userId);
    return toTask(record);
  }

  async remove({ userId, id }: TaskRefInput): Promise<void> {
    const record = this.byId.get(id);
    if (record?.userId !== userId) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
    if (record.deleted) return;
    record.deleted = true;
    record.deletedAt = Date.now();
    record.version += 1;
    record.syncSeq = this.counter.next(userId);
  }

  async changesSince({ userId, cursor, upTo }: ChangeWindow): Promise<TaskChange[]> {
    return [...this.byId.values()]
      .filter((record) => record.userId === userId && record.syncSeq > cursor && record.syncSeq <= upTo)
      .sort(bySyncSeq)
      .map((record) => ({ ...toTask(record), syncSeq: record.syncSeq, deleted: record.deleted }));
  }

  async syncCursor(userId: string): Promise<number> {
    return this.counter.current(userId);
  }

  pruneTombstones(input: PruneTombstonesInput): number {
    const victims = pickTombstones(this.byId.values(), input);
    for (const record of victims) {
      this.byId.delete(record.id);
      this.counter.markPruned(record.userId, record.syncSeq);
    }
    return victims.length;
  }

  prunedSeq(userId: string): number {
    return this.counter.prunedSeq(userId);
  }

  hasLiveTaskInProject(projectId: string): boolean {
    for (const record of this.byId.values()) {
      if (!record.deleted && record.projectId === projectId) return true;
    }
    return false;
  }

  /** 테스트 전용 — 삭제 시각을 과거로 옮겨 30일 경계를 재현한다 */
  backdateDeletion(id: string, deletedAt: number): void {
    const record = this.byId.get(id);
    if (record?.deleted) record.deletedAt = deletedAt;
  }
}

/** 메모리 tombstone 정리 — SqlTombstonePruner와 같은 규칙 (T052 C) */
export class InMemoryTombstonePruner implements TombstonePruner {
  constructor(
    private readonly tasks: InMemoryTaskStore,
    private readonly projects: InMemoryProjectStore,
  ) {}

  async pruneTombstones(input: PruneTombstonesInput): Promise<PruneTombstonesResult> {
    const tasks = this.tasks.pruneTombstones(input);
    const projects = this.projects.pruneTombstones(input, (projectId) => this.tasks.hasLiveTaskInProject(projectId));
    return { tasks, projects };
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

  async changes({ userId, cursor, limit }: ListChangesInput) {
    const prunedSeq = this.tasks.prunedSeq(userId);
    if (isSyncCursorExpired(cursor, prunedSeq)) {
      throw new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED);
    }
    const pageStart = Math.max(cursor, prunedSeq);
    const everything = { userId, cursor, upTo: Number.POSITIVE_INFINITY };
    const [tasks, projects, current] = await Promise.all([
      this.tasks.changesSince(everything),
      this.projects.changesSince(everything),
      this.tasks.syncCursor(userId),
    ]);
    const pageEnd =
      limit === undefined
        ? undefined
        : syncPageEnd(
            [...tasks, ...projects].map((change) => change.syncSeq).filter((seq) => seq > pageStart),
            limit,
          );
    const upTo = pageEnd ?? current;
    const inPage = (change: { syncSeq: number }) => change.syncSeq <= upTo;
    return { tasks: tasks.filter(inPage), projects: projects.filter(inPage), cursor: upTo, hasMore: pageEnd !== undefined };
  }
}
