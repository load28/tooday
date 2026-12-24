import {
  InMemoryProjectStore,
  InMemoryTaskDatabase,
  InMemoryTaskStore,
  InMemoryTaskSyncReader,
  InMemoryTombstonePruner,
} from '#bff/modules/task/adapters/memory';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import type { ProjectStore, TaskStore, TaskSyncReader, TombstonePruner } from '#bff/modules/task/ports';
import { DEFAULT_USER_QUOTAS, type UserQuotas } from '#bff/platform/config/limits';
import { testDatabase } from '#bff/platform/db/testing';

export const USER_A = '00000000-0000-7000-8000-00000000000a';
export const USER_B = '00000000-0000-7000-8000-00000000000b';

export const TASK_INPUT = {
  userId: USER_A,
  title: '시간 뷰 프로토타입',
  projectId: null,
  date: '2026-07-04',
  startAt: '13:30',
  durationMin: 120,
} as const;

export const cursorOf = async (taskSync: TaskSyncReader, userId: string) =>
  (await taskSync.changes({ userId, cursor: 0 })).cursor;

export interface Stores {
  projects: ProjectStore;
  tasks: TaskStore;
  taskSync: TaskSyncReader;
  pruner: TombstonePruner;
  /** SQL 구현은 tasks.user_id FK 때문에 실제 유저 행이 필요하다 */
  seedUser: (id: string) => Promise<void>;
  markProjectDeleted: (id: string) => Promise<void>;
}

interface Implementation {
  name: string;
  make: (quotas?: UserQuotas) => Promise<Stores>;
}

function sqlImplementation(name: string, open: () => ReturnType<typeof testDatabase>): Implementation {
  return {
    name,
    make: async (quotas = DEFAULT_USER_QUOTAS) => {
      const db = await open();
      return {
        projects: new SqlProjectStore(db, quotas.projectsPerUser),
        tasks: new SqlTaskStore(db, quotas.tasksPerUser),
        taskSync: new SqlTaskSyncReader(db),
        pruner: new SqlTombstonePruner(db),
        seedUser: async (id) => {
          await db
            .insertInto('users')
            .values({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' })
            .execute();
        },
        markProjectDeleted: async (id) => {
          await db.updateTable('projects').set({ deleted_at: new Date() }).where('id', '=', id).execute();
        },
      };
    },
  };
}

const BACKENDS: Implementation[] = [
  {
    name: 'memory',
    make: async (quotas = DEFAULT_USER_QUOTAS) => {
      const db = new InMemoryTaskDatabase();
      return {
        projects: new InMemoryProjectStore(db, quotas.projectsPerUser),
        tasks: new InMemoryTaskStore(db, quotas.tasksPerUser),
        taskSync: new InMemoryTaskSyncReader(db),
        pruner: new InMemoryTombstonePruner(db),
        seedUser: async () => {},
        markProjectDeleted: async (id) => {
          const project = db.tables.projects.get(id);
          if (project) project.deletedAt = Date.now();
        },
      };
    },
  },
  sqlImplementation('sql(postgres)', testDatabase),
];

export const IMPLEMENTATIONS = BACKENDS.map(({ name, make }) => ({
  name,
  setup: async (quotas?: UserQuotas): Promise<Stores> => {
    const stores = await make(quotas);
    await stores.seedUser(USER_A);
    await stores.seedUser(USER_B);
    return stores;
  },
}));
