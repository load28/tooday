import type { Project, ProjectChange } from '@tooday/shared';
import type { Kysely } from 'kysely';
import { assertBelowQuota, lastPosition } from '#bff/modules/task/adapters/sql/create-row';
import { assertReplayable } from '#bff/modules/task/create-replay';
import type { ChangeWindow, CreateProjectInput, ProjectStore } from '#bff/modules/task/ports';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { withUserSyncLock } from '#bff/platform/db/sync';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { newId } from '#bff/platform/ids';
import { orderKeyAfter } from '#bff/platform/ordering';

export class SqlProjectReader {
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
  /** quota — 사용자당 삭제되지 않은 프로젝트 상한(T051 C) */
  constructor(
    protected override readonly db: RequestDatabase,
    private readonly quota: number,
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
