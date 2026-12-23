import type { Task, TaskChange, TaskPatch } from '@tooday/shared';
import type { Kysely, NotNull, Updateable } from 'kysely';
import { assertBelowQuota, lastPosition } from '#bff/modules/task/adapters/sql/create-row';
import { assertReplayable } from '#bff/modules/task/create-replay';
import type {
  ChangeWindow,
  CreateTaskInput,
  ListOverdueInput,
  ListTasksByProjectInput,
  ListTasksForInsightsInput,
  ListTasksRangeInput,
  OverdueTasks,
  ProjectTaskCounts,
  TaskRefInput,
  TaskStore,
  UpdateTaskInput,
} from '#bff/modules/task/ports';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema, TasksTable } from '#bff/platform/db/schema';
import { currentSyncSeq, withUserSyncLock, withUserSyncSeq } from '#bff/platform/db/sync';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { newId } from '#bff/platform/ids';
import { orderKeyAfter } from '#bff/platform/ordering';

const TASK_COLUMNS = ['id', 'project_id', 'title', 'date', 'start_at', 'duration_min', 'status', 'version'] as const;
const TASK_CHANGE_COLUMNS = [...TASK_COLUMNS, 'sync_seq', 'deleted_at'] as const;

interface TaskRow {
  id: string;
  project_id: string | null;
  title: string;
  date: string;
  start_at: string;
  duration_min: number;
  status: Task['status'];
  version: number;
}

const TASK_PATCH_COLUMNS: { [K in keyof TaskPatch]-?: (patch: TaskPatch) => Updateable<TasksTable> } = {
  title: ({ title }) => (title === undefined ? {} : { title }),
  projectId: ({ projectId }) => (projectId === undefined ? {} : { project_id: projectId }),
  date: ({ date }) => (date === undefined ? {} : { date }),
  startAt: ({ startAt }) => (startAt === undefined ? {} : { start_at: startAt }),
  durationMin: ({ durationMin }) => (durationMin === undefined ? {} : { duration_min: durationMin }),
  status: ({ status }) => (status === undefined ? {} : { status }),
};

function toTaskColumns(patch: TaskPatch): Updateable<TasksTable> {
  return Object.values(TASK_PATCH_COLUMNS).reduce<Updateable<TasksTable>>(
    (columns, toColumns) => Object.assign(columns, toColumns(patch)),
    {},
  );
}

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    date: row.date,
    startAt: row.start_at,
    durationMin: row.duration_min,
    status: row.status,
    version: row.version,
  };
}

function toTaskChange(row: TaskRow & { sync_seq: number; deleted_at: Date | null }): TaskChange {
  return { ...toTask(row), syncSeq: row.sync_seq, deleted: row.deleted_at !== null };
}

export class SqlTaskReader {
  constructor(protected readonly db: Kysely<DatabaseSchema>) {}

  async listRange({ userId, from, to }: ListTasksRangeInput): Promise<Task[]> {
    const rows = await this.db
      .selectFrom('tasks')
      .select(TASK_COLUMNS)
      .where('user_id', '=', userId)
      .where('deleted_at', 'is', null)
      .where('date', '>=', from)
      .where('date', '<=', to)
      .orderBy('date')
      .orderBy('start_at')
      .execute();
    return rows.map(toTask);
  }

  async findById({ userId, id }: TaskRefInput): Promise<Task | null> {
    const row = await this.db
      .selectFrom('tasks')
      .select(TASK_COLUMNS)
      .where('user_id', '=', userId)
      .where('id', '=', id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    return row ? toTask(row) : null;
  }

  async listByProject({ userId, projectId }: ListTasksByProjectInput): Promise<Task[]> {
    const rows = await this.db
      .selectFrom('tasks')
      .select(TASK_COLUMNS)
      .where('user_id', '=', userId)
      .where('project_id', '=', projectId)
      .where('deleted_at', 'is', null)
      .orderBy('date')
      .orderBy('start_at')
      .execute();
    return rows.map(toTask);
  }

  async countsByProject(userId: string): Promise<ProjectTaskCounts[]> {
    const rows = await this.db
      .selectFrom('tasks')
      .select((eb) => [
        'project_id',
        eb.fn.countAll().as('total'),
        // COUNT은 NULL을 세지 않으므로 done 행만 1로 남겨 센다
        eb.fn.count(eb.case().when('status', '=', 'done').then(eb.val(1)).end()).as('done'),
      ])
      .where('user_id', '=', userId)
      .where('deleted_at', 'is', null)
      .where('project_id', 'is not', null)
      .groupBy('project_id')
      .$narrowType<{ project_id: NotNull }>()
      .execute();
    // pg의 count는 bigint를 문자열로 돌려주므로 여기서 number로 정규화한다
    return rows.map((row) => ({
      projectId: row.project_id,
      total: Number(row.total),
      done: Number(row.done),
    }));
  }

  async listForInsights({ userId, from, to }: ListTasksForInsightsInput): Promise<Task[]> {
    return this.listRange({ userId, from, to });
  }

  async listOverdue({ userId, before, limit }: ListOverdueInput): Promise<OverdueTasks> {
    const rows = await this.db
      .selectFrom('tasks')
      .select(TASK_COLUMNS)
      .select((eb) => eb.fn.countAll().over().as('count'))
      .where('user_id', '=', userId)
      .where('deleted_at', 'is', null)
      .where('date', '<', before)
      .where('status', '!=', 'done')
      .orderBy('date')
      .orderBy('start_at')
      .orderBy('id')
      .limit(limit)
      .execute();
    // pg의 count는 bigint를 문자열로 돌려주므로 여기서 number로 정규화한다
    return { tasks: rows.map(toTask), count: Number(rows[0]?.count ?? 0) };
  }

  async changesSince({ userId, cursor, upTo }: ChangeWindow): Promise<TaskChange[]> {
    const rows = await this.db
      .selectFrom('tasks')
      .select(TASK_CHANGE_COLUMNS)
      .where('user_id', '=', userId)
      .where('sync_seq', '>', cursor)
      .where('sync_seq', '<=', upTo)
      .orderBy('sync_seq')
      .execute();
    return rows.map(toTaskChange);
  }

  async syncCursor(userId: string): Promise<number> {
    return currentSyncSeq(this.db, userId);
  }
}

export class SqlTaskStore extends SqlTaskReader implements TaskStore {
  /** quota — 사용자당 삭제되지 않은 태스크 상한(T051 C) */
  constructor(
    protected override readonly db: RequestDatabase,
    private readonly quota: number,
  ) {
    super(db);
  }

  async create({ userId, id, title, projectId, date, startAt, durationMin }: CreateTaskInput): Promise<Task> {
    return withUserSyncLock(this.db, userId, async (trx, issueSeq) => {
      // T066: 같은 클라이언트 ID의 재시도면 살아 있는 기존 행을 돌려준다(사용자 잠금 안이라 동시 재시도도 한 행).
      if (id !== undefined) {
        const existing = await trx
          .selectFrom('tasks')
          .select([...TASK_COLUMNS, 'user_id', 'deleted_at'])
          .where('id', '=', id)
          .executeTakeFirst();
        if (existing) {
          assertReplayable(
            { userId: existing.user_id, deleted: existing.deleted_at !== null },
            { userId, notFound: DOMAIN_ERROR_CODES.TASK_NOT_FOUND },
          );
          return toTask(existing);
        }
      }
      await assertBelowQuota(trx, 'tasks', userId, this.quota);
      const last = await lastPosition(trx, 'tasks', userId);
      const seq = await issueSeq();
      const row = await trx
        .insertInto('tasks')
        .values({
          id: id ?? newId(),
          user_id: userId,
          project_id: projectId,
          title,
          date,
          start_at: startAt,
          duration_min: durationMin,
          status: 'todo',
          position: orderKeyAfter(last),
          sync_seq: seq,
          deleted_at: null,
        })
        .onConflict((conflict) => conflict.column('id').doNothing())
        .returning(TASK_COLUMNS)
        .executeTakeFirst();
      if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
      return toTask(row);
    });
  }

  async update({ userId, id, patch }: UpdateTaskInput): Promise<Task> {
    return withUserSyncSeq(this.db, userId, async (trx, seq) => {
      const now = new Date();
      const row = await trx
        .updateTable('tasks')
        .set((eb) => ({
          ...toTaskColumns(patch),
          version: eb('version', '+', 1),
          updated_at: now,
          sync_seq: seq,
        }))
        .where('user_id', '=', userId)
        .where('id', '=', id)
        .where('deleted_at', 'is', null)
        .returning(TASK_COLUMNS)
        .executeTakeFirst();
      if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
      return toTask(row);
    });
  }

  async remove({ userId, id }: TaskRefInput): Promise<void> {
    return withUserSyncSeq(this.db, userId, async (trx, seq) => {
      const now = new Date();
      const row = await trx
        .updateTable('tasks')
        .set((eb) => ({ deleted_at: now, updated_at: now, sync_seq: seq, version: eb('version', '+', 1) }))
        .where('user_id', '=', userId)
        .where('id', '=', id)
        .where('deleted_at', 'is', null)
        .returning('id')
        .executeTakeFirst();
      if (!row) throw new DomainError(DOMAIN_ERROR_CODES.TASK_NOT_FOUND);
    });
  }
}
