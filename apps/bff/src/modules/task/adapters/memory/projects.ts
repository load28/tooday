import type { Project, ProjectChange } from '@tooday/shared';
import type { ChangeWindow } from '#bff/modules/task/adapters/change-window';
import { createRow } from '#bff/modules/task/adapters/memory/create-row';
import {
  changedRowsIn,
  findLiveRow,
  type InMemoryTaskDatabase,
  liveRowsOf,
  type ProjectRow,
} from '#bff/modules/task/adapters/memory/database';
import type { CreateProjectInput, ProjectStore } from '#bff/modules/task/ports';
import type { UserQuotas } from '#bff/platform/config/limits';

function toProject({ id, name, color }: ProjectRow): Project {
  return { id, name, color };
}

function byPosition(a: ProjectRow, b: ProjectRow): number {
  return a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1;
}

export class InMemoryProjectReader {
  constructor(protected readonly db: InMemoryTaskDatabase) {}

  async listByUser(userId: string): Promise<Project[]> {
    return liveRowsOf(this.db.tables.projects, userId).sort(byPosition).map(toProject);
  }

  async findById(ref: { userId: string; id: string }): Promise<Project | null> {
    const row = findLiveRow(this.db.tables.projects, ref);
    return row ? toProject(row) : null;
  }

  async changesSince(window: ChangeWindow): Promise<ProjectChange[]> {
    return changedRowsIn(this.db.tables.projects, window).map((row) => ({
      ...toProject(row),
      syncSeq: row.syncSeq,
      deleted: row.deletedAt !== null,
    }));
  }
}

export class InMemoryProjectStore extends InMemoryProjectReader implements ProjectStore {
  constructor(
    db: InMemoryTaskDatabase,
    private readonly quotas: Pick<UserQuotas, 'projectsPerUser'>,
  ) {
    super(db);
  }

  async create({ userId, id, name, color }: CreateProjectInput): Promise<{ project: Project; syncSeq: number }> {
    const row = createRow(this.db, {
      table: 'projects',
      userId,
      id,
      quota: this.quotas.projectsPerUser,
      toRow: (columns) => ({ ...columns, name, color }),
    });
    return { project: toProject(row), syncSeq: row.syncSeq };
  }
}
