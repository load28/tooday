import type { Project, ProjectChange } from '@tooday/shared';
import type { Kysely } from 'kysely';
import type { ChangeWindow } from '#bff/modules/task/adapters/change-window';
import { createRow } from '#bff/modules/task/adapters/sql/create-row';
import type { CreateProjectInput, ProjectStore } from '#bff/modules/task/ports';
import type { UserQuotas } from '#bff/platform/config/limits';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';

const PROJECT_COLUMNS = ['id', 'name', 'color'] as const;

export class SqlProjectReader {
  constructor(protected readonly db: Kysely<DatabaseSchema>) {}

  async listByUser(userId: string): Promise<Project[]> {
    return this.db
      .selectFrom('projects')
      .select(PROJECT_COLUMNS)
      .where('user_id', '=', userId)
      .where('deleted_at', 'is', null)
      .orderBy('position')
      .orderBy('id')
      .execute();
  }

  async findById({ userId, id }: { userId: string; id: string }): Promise<Project | null> {
    const row = await this.db
      .selectFrom('projects')
      .select(PROJECT_COLUMNS)
      .where('user_id', '=', userId)
      .where('id', '=', id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst();
    return row ?? null;
  }

  async changesSince({ userId, cursor, upTo }: ChangeWindow): Promise<ProjectChange[]> {
    const rows = await this.db
      .selectFrom('projects')
      .select([...PROJECT_COLUMNS, 'sync_seq', 'deleted_at'])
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
  constructor(
    protected override readonly db: RequestDatabase,
    private readonly quotas: Pick<UserQuotas, 'projectsPerUser'>,
  ) {
    super(db);
  }

  async create({ userId, id, name, color }: CreateProjectInput): Promise<{ project: Project; syncSeq: number }> {
    const row = await createRow(this.db, {
      table: 'projects',
      userId,
      id,
      quota: this.quotas.projectsPerUser,
      find: (trx, clientId) =>
        trx
          .selectFrom('projects')
          .select([...PROJECT_COLUMNS, 'user_id', 'sync_seq', 'deleted_at'])
          .where('id', '=', clientId)
          .executeTakeFirst(),
      insert: (trx, columns) =>
        trx
          .insertInto('projects')
          .values({ ...columns, name, color })
          .onConflict((conflict) => conflict.column('id').doNothing())
          .returning([...PROJECT_COLUMNS, 'sync_seq'])
          .executeTakeFirst(),
    });
    return { project: { id: row.id, name: row.name, color: row.color }, syncSeq: row.sync_seq };
  }
}
