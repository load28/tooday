import { beforeEach, describe, expect, it } from 'bun:test';
import type { Transaction } from 'kysely';
import { SqlRefreshTokenStore } from '#bff/modules/auth/adapters/sql';
import type { RefreshTokenStore } from '#bff/modules/auth/ports';
import { SqlProjectStore, SqlTaskStore, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import type { ProjectStore, TaskStore } from '#bff/modules/task/ports';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import type { RequestDatabase } from '#bff/platform/db/postgres';
import type { DatabaseSchema } from '#bff/platform/db/schema';
import { testDatabase, waitForLockWaiters } from '#bff/platform/db/testing';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

const LEAVING = '00000000-0000-7000-8000-00000000000a';
const STAYING = '00000000-0000-7000-8000-00000000000b';
const TASK = { title: '일', date: '2026-07-04', startAt: '09:00', durationMin: 30 };
const LONG_AGO = new Date('2020-01-01T00:00:00Z');
const PRUNE_ALL = { deletedBefore: new Date('2021-01-01T00:00:00Z'), limit: 100 };

let db: RequestDatabase;
let tasks: SqlTaskStore;
let projects: SqlProjectStore;
let refreshTokens: SqlRefreshTokenStore;
let taskId: string;
let projectId: string;
let token: string;
let sessionId: string;

beforeEach(async () => {
  db = await testDatabase();
  tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS);
  projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS);
  refreshTokens = new SqlRefreshTokenStore({ db, idleTtlMs: 60_000, absoluteTtlMs: 120_000, reuseGraceMs: 0 });
  await db
    .insertInto('users')
    .values([LEAVING, STAYING].map((id) => ({ id, email: `${id}@tooday.app`, name: id, password_hash: 'x' })))
    .execute();
  projectId = (await projects.create({ userId: LEAVING, name: '앱', color: 'blue' })).project.id;
  taskId = (await tasks.create({ ...TASK, userId: LEAVING, projectId })).id;
  ({ token, sessionId } = await refreshTokens.issue(LEAVING));
});

type TaskReads = 'listRange' | 'findById' | 'listByProject' | 'countsByProject' | 'listOverdue';
type ProjectReads = 'listByUser' | 'findById';
type SessionReads = 'findRenewableUserId' | 'isSessionLive';
type NeverWaitsWhileHoldingRows = 'issue' | 'revokeAll' | 'deleteExpired';

const TASK_WRITES: Record<Exclude<keyof TaskStore, TaskReads>, () => Promise<unknown>> = {
  create: () => tasks.create({ ...TASK, userId: LEAVING, projectId: null }),
  update: () => tasks.update({ userId: LEAVING, id: taskId, patch: { status: 'done' } }),
  remove: () => tasks.remove({ userId: LEAVING, id: taskId }),
};

const PROJECT_WRITES: Record<Exclude<keyof ProjectStore, ProjectReads>, () => Promise<unknown>> = {
  create: () => projects.create({ userId: LEAVING, name: '새 앱', color: 'mint' }),
};

const SESSION_WRITES: Record<
  Exclude<keyof RefreshTokenStore, SessionReads | NeverWaitsWhileHoldingRows>,
  { write: () => Promise<unknown>; whenGone: null | undefined }
> = {
  issueChild: { write: () => refreshTokens.issueChild(sessionId), whenGone: null },
  rotate: { write: () => refreshTokens.rotate(token), whenGone: null },
  revoke: { write: () => refreshTokens.revoke(token), whenGone: undefined },
  revokeAllForUser: { write: () => refreshTokens.revokeAllForUser(LEAVING), whenGone: undefined },
};

const lockForDeletion = (trx: Transaction<DatabaseSchema>) =>
  trx.selectFrom('users').select('id').where('id', '=', LEAVING).forUpdate().execute();

const deleteAccount = (trx: Transaction<DatabaseSchema>) => trx.deleteFrom('users').where('id', '=', LEAVING).execute();

const remainingUsers = async () => (await db.selectFrom('users').select('id').execute()).map(({ id }) => id);

async function outcomeAfterDeletion(write: () => Promise<unknown>): Promise<unknown> {
  const { late } = await db.transaction().execute(async (deletion) => {
    await lockForDeletion(deletion);
    const late = write().catch((error: unknown) => error);
    await waitForLockWaiters(db, 1);
    await deleteAccount(deletion);
    return { late };
  });
  return late;
}

describe('계정 삭제와 겹친 쓰기는 사용자 행부터 잠근다 (T341)', () => {
  it.each([
    ...Object.entries(TASK_WRITES).map(([name, write]) => [`tasks.${name}`, write] as const),
    ...Object.entries(PROJECT_WRITES).map(([name, write]) => [`projects.${name}`, write] as const),
  ])('%s: 삭제를 기다린 뒤 UNAUTHENTICATED로 끝나고, 계정은 지워진다', async (_, write) => {
    expect(await outcomeAfterDeletion(write)).toEqual(new DomainError(DOMAIN_ERROR_CODES.UNAUTHENTICATED));
    expect(await remainingUsers()).toEqual([STAYING]);
  });

  it.each(Object.entries(SESSION_WRITES))(
    'DB에 두는 세션의 %s: 삭제를 기다린 뒤 없는 세션으로 끝나고, 계정은 지워진다',
    async (_, { write, whenGone }) => {
      expect(await outcomeAfterDeletion(write)).toBe(whenGone);
      expect(await remainingUsers()).toEqual([STAYING]);
    },
  );

  it('비밀번호를 바꾸는 트랜잭션은 쓰기도 세션의 갱신과 폐기도 막지 않는다', async () => {
    await db.transaction().execute(async (change) => {
      await change.updateTable('users').set({ password_hash: 'y' }).where('id', '=', LEAVING).execute();
      for (const write of [...Object.values(TASK_WRITES), ...Object.values(PROJECT_WRITES)]) await write();
      expect(await refreshTokens.rotate(token)).toMatchObject({ userId: LEAVING });
      await refreshTokens.revokeAllForUser(LEAVING);
    });
    expect(await db.selectFrom('refresh_tokens').select('token_hash').execute()).toEqual([]);
  });
});

describe('지운 표시 정리는 사용자 행을 기다리지 않는다 (T341)', () => {
  beforeEach(async () => {
    await db.deleteFrom('tasks').execute();
    for (const userId of [LEAVING, STAYING]) {
      const { project } = await projects.create({ userId, name: '지운 앱', color: 'gray' });
      const task = await tasks.create({ ...TASK, userId, projectId: null });
      await db.updateTable('projects').set({ deleted_at: LONG_AGO }).where('id', '=', project.id).execute();
      await db.updateTable('tasks').set({ deleted_at: LONG_AGO }).where('id', '=', task.id).execute();
    }
  });

  it('지워지는 계정의 것은 건너뛰고 다른 사용자의 것은 지우며, 그 계정도 지워진다', async () => {
    const pruned = await db.transaction().execute(async (deletion) => {
      await lockForDeletion(deletion);
      const pruned = await new SqlTombstonePruner(db).pruneTombstones(PRUNE_ALL);
      await deleteAccount(deletion);
      return pruned;
    });

    expect(pruned).toEqual({ tasks: 1, projects: 1 });
    expect(await remainingUsers()).toEqual([STAYING]);
  });

  it('비밀번호를 바꾸는 중인 사용자의 것은 기다리지 않고 다음 번에 지운다', async () => {
    const pruner = new SqlTombstonePruner(db);
    const pruned = await db.transaction().execute(async (change) => {
      await change.updateTable('users').set({ password_hash: 'y' }).where('id', '=', LEAVING).execute();
      return pruner.pruneTombstones(PRUNE_ALL);
    });

    expect(pruned).toEqual({ tasks: 1, projects: 1 });
    expect(await pruner.pruneTombstones(PRUNE_ALL)).toEqual({ tasks: 1, projects: 1 });
  });

  it('쓰기가 사용자 행을 쥐고 있어도 그 사용자의 것을 지운다', async () => {
    const pruned = await db.transaction().execute(async (write) => {
      await write.selectFrom('users').select('id').forKeyShare().execute();
      return new SqlTombstonePruner(db).pruneTombstones(PRUNE_ALL);
    });

    expect(pruned).toEqual({ tasks: 2, projects: 2 });
  });
});
