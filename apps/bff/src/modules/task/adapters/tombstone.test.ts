import { describe, expect, it } from 'bun:test';
import { sql } from 'kysely';
import { SqlUserStore } from '#bff/modules/auth/adapters/sql';
import { SqlProjectStore, SqlTaskStore, SqlTaskSyncReader, SqlTombstonePruner } from '#bff/modules/task/adapters/sql';
import { pruneTombstonesOnce, TOMBSTONE_RETENTION_MS } from '#bff/modules/task/tombstone-sweeper';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';
import { testDatabase } from '#bff/platform/db/testing';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

const NOW = Date.parse('2026-11-29T00:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const TASK = { projectId: null, date: '2026-11-29', startAt: '09:00', durationMin: 30 };

async function setup() {
  const db = await testDatabase();
  const users = new SqlUserStore(db);
  const tasks = new SqlTaskStore(db, DEFAULT_USER_QUOTAS.tasksPerUser);
  const projects = new SqlProjectStore(db, DEFAULT_USER_QUOTAS.projectsPerUser);
  const reader = new SqlTaskSyncReader(db);
  const pruner = new SqlTombstonePruner(db);
  const user = await users.create({
    email: 'prune@tooday.app',
    password: 'correct-horse-battery',
    name: '정리',
    requestId: null,
  });
  const other = await users.create({
    email: 'other@tooday.app',
    password: 'correct-horse-battery',
    name: '다른',
    requestId: null,
  });
  /** 태스크를 만들고 지운 뒤 삭제 시각을 deletedAt으로 옮긴다 — 삭제 seq를 돌려준다 */
  const tombstone = async (userId: string, deletedAt: number) => {
    const task = await tasks.create({ userId, title: '지울 일', ...TASK });
    await tasks.remove({ userId, id: task.id });
    await db
      .updateTable('tasks')
      .set({ deleted_at: new Date(deletedAt) })
      .where('id', '=', task.id)
      .execute();
    const row = await db.selectFrom('tasks').select('sync_seq').where('id', '=', task.id).executeTakeFirstOrThrow();
    return { id: task.id, seq: row.sync_seq };
  };
  const prunedSeq = async (userId: string) =>
    (await db.selectFrom('users').select('sync_pruned_seq').where('id', '=', userId).executeTakeFirstOrThrow()).sync_pruned_seq;
  const exists = async (table: 'tasks' | 'projects', id: string) =>
    (await db.selectFrom(table).select('id').where('id', '=', id).executeTakeFirst()) !== undefined;
  return { db, tasks, projects, reader, pruner, user, other, tombstone, prunedSeq, exists };
}

describe('SqlTombstonePruner (T052 C)', () => {
  it('30일 경계: 30일을 넘긴 tombstone만 지우고, 살아 있는 행과 최근 tombstone은 남긴다', async () => {
    const { tasks, pruner, user, tombstone, prunedSeq, exists } = await setup();
    const live = await tasks.create({ userId: user.id, title: '살아 있는 일', ...TASK });
    const old = await tombstone(user.id, NOW - TOMBSTONE_RETENTION_MS - 1_000);
    const recent = await tombstone(user.id, NOW - TOMBSTONE_RETENTION_MS + 1_000);

    expect(await pruneTombstonesOnce({ pruner, now: () => NOW })).toEqual({
      deleted: { tasks: 1, projects: 0 },
      finished: true,
    });
    expect(await exists('tasks', old.id)).toBe(false);
    expect(await exists('tasks', recent.id)).toBe(true);
    expect(await exists('tasks', live.id)).toBe(true);
    expect(await prunedSeq(user.id)).toBe(old.seq);
  });

  it('sync_pruned_seq는 사용자별 최대 seq로만 오르고, 다른 사용자는 건드리지 않는다', async () => {
    const { pruner, user, other, tombstone, prunedSeq } = await setup();
    await tombstone(user.id, NOW - 40 * DAY_MS);
    const newest = await tombstone(user.id, NOW - 35 * DAY_MS);
    await tombstone(other.id, NOW - 10 * DAY_MS);

    await pruneTombstonesOnce({ pruner, now: () => NOW });
    expect(await prunedSeq(user.id)).toBe(newest.seq);
    expect(await prunedSeq(other.id)).toBe(0);
  });

  it('정리 seq보다 이른 커서(0 제외)는 SYNC_CURSOR_EXPIRED, 0·정리 seq 이상은 정상', async () => {
    const { reader, pruner, user, tombstone } = await setup();
    const pruned = await tombstone(user.id, NOW - 40 * DAY_MS);
    await pruneTombstonesOnce({ pruner, now: () => NOW });

    await expect(reader.changes({ userId: user.id, cursor: pruned.seq - 1 })).rejects.toMatchObject(
      new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED),
    );
    const fromZero = await reader.changes({ userId: user.id, cursor: 0 });
    expect(fromZero.tasks.find((task) => task.id === pruned.id)).toBeUndefined();
    expect((await reader.changes({ userId: user.id, cursor: pruned.seq })).cursor).toBeGreaterThanOrEqual(pruned.seq);
  });

  it('살아 있는 태스크가 참조하는 프로젝트 tombstone은 남긴다(FK set null이 델타 밖 변경을 만들지 않게)', async () => {
    const { db, tasks, projects, pruner, user, exists } = await setup();
    const { project: referenced } = await projects.create({ userId: user.id, name: '참조됨', color: 'blue' });
    const { project: orphan } = await projects.create({ userId: user.id, name: '고아', color: 'mint' });
    await tasks.create({ userId: user.id, title: '참조하는 일', ...TASK, projectId: referenced.id });
    await db
      .updateTable('projects')
      .set({ deleted_at: new Date(NOW - 40 * DAY_MS) })
      .where('id', 'in', [referenced.id, orphan.id])
      .execute();

    expect(await pruneTombstonesOnce({ pruner, now: () => NOW })).toEqual({
      deleted: { tasks: 0, projects: 1 },
      finished: true,
    });
    expect(await exists('projects', referenced.id)).toBe(true);
    expect(await exists('projects', orphan.id)).toBe(false);
  });

  it('프로젝트 tombstone을 지우면 sync_pruned_seq를 그 프로젝트의 seq로 올린다', async () => {
    const { db, projects, pruner, user, prunedSeq } = await setup();
    const { project: orphan } = await projects.create({ userId: user.id, name: '고아', color: 'mint' });
    const { sync_seq } = await db
      .updateTable('projects')
      .set({ deleted_at: new Date(NOW - 40 * DAY_MS) })
      .where('id', '=', orphan.id)
      .returning('sync_seq')
      .executeTakeFirstOrThrow();

    expect(await pruneTombstonesOnce({ pruner, now: () => NOW })).toEqual({
      deleted: { tasks: 0, projects: 1 },
      finished: true,
    });
    expect(await prunedSeq(user.id)).toBe(sync_seq);
  });

  it('배치 단위로 나눠 지운다 — batchSize 2로 5행이면 3배치에 모두 정리', async () => {
    const { db, pruner, user, tombstone } = await setup();
    for (let i = 0; i < 5; i += 1) await tombstone(user.id, NOW - (40 + i) * DAY_MS);
    let calls = 0;
    const counting = {
      pruneTombstones: (input: Parameters<typeof pruner.pruneTombstones>[0]) => {
        calls += 1;
        expect(input.limit).toBe(2);
        return pruner.pruneTombstones(input);
      },
    };
    const limits = { batchSize: 2, maxBatches: 100 };
    expect(await pruneTombstonesOnce({ pruner: counting, now: () => NOW, limits })).toEqual({
      deleted: { tasks: 5, projects: 0 },
      finished: true,
    });
    expect(calls).toBe(3);
    const { rows } = await sql<{ count: number }>`select count(*)::int as count from tasks where deleted_at is not null`.execute(
      db,
    );
    expect(rows[0]?.count).toBe(0);
  });
});
