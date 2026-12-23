import type { Project, ProjectChange, Task, TaskChange, TaskPatch, TaskScope } from '@tooday/shared';
import type { Kysely, NotNull, RawBuilder, Transaction, Updateable } from 'kysely';
import { sql } from 'kysely';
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
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema, TasksTable } from '#bff/platform/db/schema';
import {
  currentSyncSeq,
  isSyncCursorExpired,
  prunedSyncSeq,
  syncPageEnd,
  withUserSyncLock,
  withUserSyncSeq,
} from '#bff/platform/db/sync';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { newId } from '#bff/platform/ids';
import { orderKeyAfter } from '#bff/platform/ordering';

/**
 * 사용자별 쿼터 검사(T051 C). withUserSyncLock의 유저 advisory lock 안에서 호출되므로
 * 같은 유저의 동시 생성이 검사와 삽입 사이에 끼어들 수 없다 — 경합으로 상한을 넘지 않는다.
 */
async function assertBelowQuota(
  trx: Transaction<DatabaseSchema>,
  table: 'tasks' | 'projects',
  userId: string,
  quota: number,
): Promise<void> {
  const { count } = await trx
    .selectFrom(table)
    .select((eb) => eb.fn.countAll().as('count'))
    .where('user_id', '=', userId)
    .where('deleted_at', 'is', null)
    .executeTakeFirstOrThrow();
  if (Number(count) >= quota) {
    throw new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED);
  }
}

async function lastPosition(
  trx: Transaction<DatabaseSchema>,
  table: 'tasks' | 'projects',
  userId: string,
): Promise<string | null> {
  const last = await trx
    .selectFrom(table)
    .select('position')
    .where('user_id', '=', userId)
    .orderBy('position', 'desc')
    .limit(1)
    .executeTakeFirst();
  return last?.position ?? null;
}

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

class SqlProjectReader {
  constructor(protected readonly db: Kysely<DatabaseSchema>) {}

  async listByUser(userId: string): Promise<Project[]> {
    return this.db
      .selectFrom('projects')
      .select(['id', 'name', 'color'])
      .where('user_id', '=', userId)
      .where('deleted_at', 'is', null)
      .orderBy('position')
      .orderBy('id')
      .execute();
  }

  async findById({ userId, id }: { userId: string; id: string }): Promise<Project | null> {
    const row = await this.db
      .selectFrom('projects')
      .select(['id', 'name', 'color'])
      .where('user_id', '=', userId)
      .where('id', '=', id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    return row ?? null;
  }

  async changesSince({ userId, cursor, upTo }: ChangeWindow): Promise<ProjectChange[]> {
    const rows = await this.db
      .selectFrom('projects')
      .select(['id', 'name', 'color', 'sync_seq', 'deleted_at'])
      .where('user_id', '=', userId)
      .where('sync_seq', '>', cursor)
      .where('sync_seq', '<=', upTo)
      .orderBy('sync_seq')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      syncSeq: row.sync_seq,
      deleted: row.deleted_at !== null,
    }));
  }
}

export class SqlProjectStore extends SqlProjectReader implements ProjectStore {
  /** quota — 사용자당 삭제되지 않은 프로젝트 상한(T051 C). 기본값은 스펙 값 */
  constructor(
    protected override readonly db: RequestDatabase,
    private readonly quota: number = DEFAULT_USER_QUOTAS.projectsPerUser,
  ) {
    super(db);
  }

  async create({ userId, id, name, color }: CreateProjectInput): Promise<{ project: Project; syncSeq: number }> {
    return withUserSyncLock(this.db, userId, async (trx, issueSeq) => {
      // T066: 같은 클라이언트 ID의 재시도면 살아 있는 기존 행을 돌려준다(사용자 잠금 안이라 동시 재시도도 한 행).
      if (id !== undefined) {
        const existing = await trx
          .selectFrom('projects')
          .select(['id', 'name', 'color', 'user_id', 'sync_seq', 'deleted_at'])
          .where('id', '=', id)
          .executeTakeFirst();
        if (existing) {
          assertReplayable(
            { userId: existing.user_id, deleted: existing.deleted_at !== null },
            { userId, notFound: DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND },
          );
          return { project: { id: existing.id, name: existing.name, color: existing.color }, syncSeq: existing.sync_seq };
        }
      }
      await assertBelowQuota(trx, 'projects', userId, this.quota);
      const last = await lastPosition(trx, 'projects', userId);
      const seq = await issueSeq();
      const project: Project = { id: id ?? newId(), name, color };
      const inserted = await trx
        .insertInto('projects')
        .values({
          ...project,
          user_id: userId,
          position: orderKeyAfter(last),
          sync_seq: seq,
          deleted_at: null,
        })
        .onConflict((conflict) => conflict.column('id').doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!inserted) throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);
      return { project, syncSeq: seq };
    });
  }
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
  /** quota — 사용자당 삭제되지 않은 태스크 상한(T051 C). 기본값은 스펙 값 */
  constructor(
    protected override readonly db: RequestDatabase,
    private readonly quota: number = DEFAULT_USER_QUOTAS.tasksPerUser,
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
      const prunedSeq = await prunedSyncSeq(trx, userId);
      if (isSyncCursorExpired(cursor, prunedSeq)) {
        throw new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED);
      }
      const pageStart = Math.max(cursor, prunedSeq);
      const pageEnd =
        limit === undefined
          ? undefined
          : syncPageEnd(await nextChangeSeqs(trx, { userId, cursor: pageStart, count: limit + 1 }), limit);
      const window = { userId, cursor, upTo: pageEnd ?? (await currentSyncSeq(trx, userId)) };
      const tasks = await new SqlTaskReader(trx).changesSince(window);
      const projects = await new SqlProjectReader(trx).changesSince(window);
      return { tasks, projects, cursor: window.upTo, hasMore: pageEnd !== undefined };
    });
  }
}

/**
 * tombstone 정리 (T052 C). 테이블별 한 트랜잭션에서
 * 1) deletedBefore 이전 tombstone을 최대 limit개 고르고(SKIP LOCKED — 여러 인스턴스가 같이 돌아도 겹치지 않음)
 * 2) 하드 삭제하고 3) 사용자별 최대 seq로 users.sync_pruned_seq를 올린다(GREATEST — 뒤로 가지 않음).
 *
 * 프로젝트는 살아 있는 태스크가 참조하지 않는 것만 지운다 — FK(on delete set null)가 seq 증가 없이
 * 태스크의 project_id를 바꾸면 델타에 실리지 않는 변경이 생기기 때문이다.
 */
export class SqlTombstonePruner implements TombstonePruner {
  constructor(private readonly db: Kysely<DatabaseSchema>) {}

  async pruneTombstones({ deletedBefore, limit }: PruneTombstonesInput): Promise<PruneTombstonesResult> {
    const tasks = await this.removeVictims(
      'tasks',
      sql`
        select id from tasks
        where deleted_at is not null and deleted_at < ${deletedBefore}
        order by deleted_at
        limit ${limit}
        for update skip locked
      `,
    );
    const projects = await this.removeVictims(
      'projects',
      sql`
        select p.id from projects p
        where p.deleted_at is not null and p.deleted_at < ${deletedBefore}
          and not exists (select 1 from tasks x where x.project_id = p.id and x.deleted_at is null)
        order by p.deleted_at
        limit ${limit}
        for update of p skip locked
      `,
    );
    return { tasks, projects };
  }

  private removeVictims(table: 'tasks' | 'projects', victims: RawBuilder<unknown>): Promise<number> {
    return this.db.transaction().execute(async (trx) => {
      const { rows } = await sql<{ count: number }>`
        with victims as (${victims}), removed as (
          delete from ${sql.table(table)} r using victims v where r.id = v.id
          returning r.user_id, r.sync_seq
        ), bumped as (
          update users u set sync_pruned_seq = greatest(u.sync_pruned_seq, m.max_seq)
          from (select user_id, max(sync_seq) as max_seq from removed group by user_id) m
          where u.id = m.user_id
          returning u.id
        )
        select count(*)::int as count from removed
      `.execute(trx);
      return rows[0]?.count ?? 0;
    });
  }
}
