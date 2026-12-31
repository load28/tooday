import { describe, expect, it } from 'bun:test';
import { cursorOf, IMPLEMENTATIONS, type Stores, TASK_INPUT, USER_A, USER_B } from '#bff/modules/task/adapters/stores.fixture';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

describe.each(IMPLEMENTATIONS)('동기화 읽기 — $name', ({ setup }) => {
  it('스냅샷 커서 이후의 수정·삭제를 놓치지 않고 사용자별로 격리한다', async () => {
    const { tasks, projects, taskSync } = await setup();
    await projects.create({ userId: USER_A, name: '계획', color: 'blue' });
    const task = await tasks.create(TASK_INPUT);
    const snapshot = await taskSync.snapshot({
      userId: USER_A,
      scope: { kind: 'range', from: '2026-07-01', to: '2026-07-31' },
    });
    expect(snapshot.tasks).toEqual([task]);
    expect(snapshot.cursor).toBe(2);
    await tasks.update({ userId: USER_A, id: task.id, patch: { title: '수정' } });
    await tasks.remove({ userId: USER_A, id: task.id });
    const delta = await taskSync.changes({ userId: USER_A, cursor: snapshot.cursor });
    expect(delta.tasks).toMatchObject([{ id: task.id, title: '수정', version: 3, deleted: true }]);
    expect(delta.cursor).toBe(4);
    expect(await taskSync.changes({ userId: USER_A, cursor: delta.cursor })).toEqual({
      tasks: [],
      projects: [],
      cursor: 4,
      hasMore: false,
    });
    expect(await taskSync.changes({ userId: USER_B, cursor: 0 })).toEqual({
      tasks: [],
      projects: [],
      cursor: 0,
      hasMore: false,
    });
  });

  it('커서가 서버의 번호보다 앞서면 변경 없이 지금 번호를 준다 (T374)', async () => {
    const { tasks, taskSync } = await setup();
    await tasks.create(TASK_INPUT);
    expect(await taskSync.changes({ userId: USER_A, cursor: 9, limit: 2 })).toEqual({
      tasks: [],
      projects: [],
      cursor: 1,
      hasMore: false,
    });
  });

  describe('델타 페이지', () => {
    it('limit만큼 끊어 받아도 태스크와 프로젝트 변경을 빠짐없이 seq 순으로 받는다', async () => {
      const { tasks, projects, taskSync } = await setup();
      const { project: p1 } = await projects.create({ userId: USER_A, name: '하나', color: 'blue' }); // seq 1
      const t1 = await tasks.create(TASK_INPUT); // seq 2
      const t2 = await tasks.create(TASK_INPUT); // seq 3
      const { project: p2 } = await projects.create({ userId: USER_A, name: '둘', color: 'mint' }); // seq 4
      const t3 = await tasks.create(TASK_INPUT); // seq 5
      await tasks.update({ userId: USER_A, id: t1.id, patch: { title: '고침' } }); // seq 6
      await tasks.remove({ userId: USER_A, id: t2.id }); // seq 7
      const { project: p3 } = await projects.create({ userId: USER_A, name: '셋', color: 'pink' }); // seq 8

      const first = await taskSync.changes({ userId: USER_A, cursor: 0, limit: 2 });
      expect(first).toMatchObject({ tasks: [], projects: [{ id: p1.id }, { id: p2.id }], cursor: 4, hasMore: true });
      const second = await taskSync.changes({ userId: USER_A, cursor: first.cursor, limit: 2 });
      expect(second).toMatchObject({
        tasks: [{ id: t3.id }, { id: t1.id, title: '고침' }],
        projects: [],
        cursor: 6,
        hasMore: true,
      });
      expect(second.tasks).toHaveLength(2);
      const third = await taskSync.changes({ userId: USER_A, cursor: second.cursor, limit: 2 });
      expect(third).toMatchObject({
        tasks: [{ id: t2.id, deleted: true }],
        projects: [{ id: p3.id }],
        cursor: 8,
        hasMore: false,
      });
      expect(third.tasks).toHaveLength(1);
    });

    it('남은 변경을 다 받으면 커서를 마지막 행이 아니라 현재 seq로 옮긴다', async () => {
      const { tasks, taskSync, pruner } = await setup();
      await tasks.create(TASK_INPUT);
      await tasks.create(TASK_INPUT);
      const gone = await tasks.create(TASK_INPUT);
      await tasks.remove({ userId: USER_A, id: gone.id });
      await pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 });
      const page = await taskSync.changes({ userId: USER_A, cursor: 0, limit: 2 });
      expect(page.tasks).toHaveLength(2);
      expect(page).toMatchObject({ cursor: 4, hasMore: false });
      expect(await taskSync.changes({ userId: USER_A, cursor: page.cursor, limit: 2 })).toEqual({
        tasks: [],
        projects: [],
        cursor: 4,
        hasMore: false,
      });
    });

    it('tombstone이 정리된 사용자가 커서 0부터 이어받아도 받은 커서가 만료되지 않는다', async () => {
      const { tasks, taskSync, pruner } = await setup();
      const a = await tasks.create(TASK_INPUT); // seq 1
      const b = await tasks.create(TASK_INPUT); // seq 2
      const gone = await tasks.create(TASK_INPUT); // seq 3
      await tasks.remove({ userId: USER_A, id: gone.id }); // seq 4
      await pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 });
      const c = await tasks.create(TASK_INPUT); // seq 5
      const d = await tasks.create(TASK_INPUT); // seq 6

      const first = await taskSync.changes({ userId: USER_A, cursor: 0, limit: 1 });
      expect(first.tasks.map((task) => task.id)).toEqual([a.id, b.id, c.id]);
      expect(first).toMatchObject({ cursor: 5, hasMore: true });
      const rest = await taskSync.changes({ userId: USER_A, cursor: first.cursor, limit: 1 });
      expect(rest).toMatchObject({ tasks: [{ id: d.id }], cursor: 6, hasMore: false });
    });
  });

  it('컬렉션 범위 스냅샷은 ID·프로젝트·날짜·사용자 경계를 지킨다', async () => {
    const { tasks, projects, taskSync } = await setup();
    const { project } = await projects.create({ userId: USER_A, name: '계획', color: 'mint' });
    const task = await tasks.create({ ...TASK_INPUT, projectId: project.id });
    await tasks.create({ ...TASK_INPUT, title: '프로젝트 밖', date: '2026-08-01' });
    const single = await taskSync.snapshot({ userId: USER_A, scope: { kind: 'task', id: task.id } });
    expect(single).toEqual({ tasks: [task], projects: [project], cursor: 3 });
    const board = await taskSync.snapshot({ userId: USER_A, scope: { kind: 'project', projectId: project.id } });
    expect(board).toEqual(single);
    const labels = await taskSync.snapshot({ userId: USER_A, scope: { kind: 'projects' } });
    expect(labels).toEqual({ tasks: [], projects: [project], cursor: 3 });
    const other = await taskSync.snapshot({ userId: USER_B, scope: { kind: 'task', id: task.id } });
    expect(other).toEqual({ tasks: [], projects: [], cursor: 0 });
  });

  it('바꾼 것이 없는 update·remove는 sync 커서를 올리지 않는다', async () => {
    const { tasks, taskSync } = await setup();
    const task = await tasks.create(TASK_INPUT);
    await tasks.remove({ userId: USER_A, id: task.id });

    await expect(tasks.update({ userId: USER_A, id: task.id, patch: { title: '늦은 수정' } })).rejects.toThrow();
    expect(await cursorOf(taskSync, USER_A)).toBe(2);
    await expect(tasks.remove({ userId: USER_A, id: crypto.randomUUID() })).rejects.toThrow();
    expect(await cursorOf(taskSync, USER_A)).toBe(2);
    await expect(tasks.update({ userId: USER_B, id: task.id, patch: { title: '남의 것' } })).rejects.toThrow();
    expect(await cursorOf(taskSync, USER_B)).toBe(0);
  });

  it('쓰기마다 유저의 sync 커서가 전진하고, 델타는 커서 이후의 변경만 내려준다', async () => {
    const { tasks, projects, taskSync } = await setup();
    const deltaAfter = (cursor: number, userId = USER_A) => taskSync.changes({ userId, cursor });
    expect(await cursorOf(taskSync, USER_A)).toBe(0);

    const { project } = await projects.create({ userId: USER_A, name: 'TooDay 앱', color: 'blue' }); // seq 1
    const task = await tasks.create(TASK_INPUT); // seq 2
    expect(await cursorOf(taskSync, USER_A)).toBe(2);

    await tasks.update({ userId: USER_A, id: task.id, patch: { status: 'done' } }); // seq 3
    const done = { ...task, status: 'done', version: 2, syncSeq: 3, deleted: false } as const;

    expect(await deltaAfter(0)).toEqual({
      tasks: [done],
      projects: [{ ...project, syncSeq: 1, deleted: false }],
      cursor: 3,
      hasMore: false,
    });
    expect(await deltaAfter(1)).toEqual({ tasks: [done], projects: [], cursor: 3, hasMore: false });
    expect(await deltaAfter(2)).toEqual({ tasks: [done], projects: [], cursor: 3, hasMore: false });
    expect(await deltaAfter(3)).toEqual({ tasks: [], projects: [], cursor: 3, hasMore: false });

    // 유저 격리 — B의 커서·델타는 A의 쓰기에 영향받지 않는다
    expect(await deltaAfter(0, USER_B)).toEqual({ tasks: [], projects: [], cursor: 0, hasMore: false });
  });

  describe('다른 유저의 변경이 함께 있을 때의 델타 (T324)', () => {
    async function writeAs({ projects, tasks }: Stores, userId: string) {
      const { project } = await projects.create({ userId, name: '계획', color: 'blue' });
      const kept = await tasks.create({ ...TASK_INPUT, userId });
      const removed = await tasks.create({ ...TASK_INPUT, userId });
      await tasks.remove({ userId, id: removed.id });
      return {
        projects: [{ ...project, syncSeq: 1, deleted: false }],
        tasks: [
          { ...kept, syncSeq: 2, deleted: false },
          { ...removed, version: 2, syncSeq: 4, deleted: true },
        ],
        cursor: 4,
        hasMore: false,
      };
    }

    it('번호가 같아도 자기 프로젝트·태스크·tombstone만 내려준다', async () => {
      const stores = await setup();
      const written = { a: await writeAs(stores, USER_A), b: await writeAs(stores, USER_B) };
      const received = {
        a: await stores.taskSync.changes({ userId: USER_A, cursor: 0 }),
        b: await stores.taskSync.changes({ userId: USER_B, cursor: 0 }),
      };
      expect(received).toEqual(written);
    });

    it('쓰기가 번갈아 와도 커서는 저마다 자기 쓰기만 센다 (T366)', async () => {
      const { tasks, taskSync } = await setup();
      await tasks.create(TASK_INPUT);
      await tasks.create({ ...TASK_INPUT, userId: USER_B });
      await tasks.create(TASK_INPUT);
      expect(await cursorOf(taskSync, USER_A)).toBe(2);
      expect(await cursorOf(taskSync, USER_B)).toBe(1);
    });

    it('다른 유저의 변경이 더 많아도 페이지는 자기 변경에서만 끊긴다', async () => {
      const stores = await setup();
      await writeAs(stores, USER_B);
      await stores.projects.create({ userId: USER_B, name: '일상', color: 'mint' });
      const mine = await stores.tasks.create(TASK_INPUT);
      expect(await stores.taskSync.changes({ userId: USER_A, cursor: 0, limit: 1 })).toEqual({
        tasks: [{ ...mine, syncSeq: 1, deleted: false }],
        projects: [],
        cursor: 1,
        hasMore: false,
      });
    });

    it('한 유저의 tombstone을 정리해도 다른 유저의 커서는 만료되지 않는다', async () => {
      const stores = await setup();
      const gone = await stores.tasks.create(TASK_INPUT);
      const cursorBeforeRemoval = await cursorOf(stores.taskSync, USER_A);
      await stores.tasks.remove({ userId: USER_A, id: gone.id });
      await stores.pruner.pruneTombstones({ deletedBefore: new Date(Date.now() + 60_000), limit: 100 });
      const theirs = await writeAs(stores, USER_B);

      await expect(stores.taskSync.changes({ userId: USER_A, cursor: cursorBeforeRemoval })).rejects.toMatchObject(
        new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED),
      );
      expect(await stores.taskSync.changes({ userId: USER_B, cursor: cursorBeforeRemoval })).toEqual({
        ...theirs,
        projects: [],
      });
    });
  });
});
