import type { Task, TaskScope, TaskSnapshotResponse } from '@tooday/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHeldScopes } from '@/entities/task/held-scopes';

const GC_MS = 100;
const week: TaskScope = { kind: 'range', from: '2026-09-14', to: '2026-09-20' };
const board: TaskScope = { kind: 'project', projectId: 'p1' };
const detail: TaskScope = { kind: 'task', id: 't1' };
const inWeek: Task = {
  id: 't1',
  projectId: null,
  title: '회의',
  date: '2026-09-16',
  startAt: '09:00',
  durationMin: 30,
  status: 'todo',
  version: 1,
};
const snapshot: TaskSnapshotResponse = { tasks: [], projects: [], cursor: 1 };
type Answer = ReturnType<typeof Promise.withResolvers<TaskSnapshotResponse>>;

function setup(initial?: TaskScope[], isAnswered: (scope: TaskScope) => boolean = () => false) {
  const session = new AbortController();
  const answers: Answer[] = [];
  const fetch = vi.fn((_scope: TaskScope) => {
    const answer = Promise.withResolvers<TaskSnapshotResponse>();
    answers.push(answer);
    return answer.promise;
  });
  const install = vi.fn(async (_snapshot: TaskSnapshotResponse) => {});
  const onExpire = vi.fn();
  const onAnswered = vi.fn();
  const created = createHeldScopes(
    { gcTime: GC_MS, signal: session.signal, isAnswered, onAnswered, fetch, install, onExpire },
    initial,
  );
  const scopes = { ...created, hold: (scope: TaskScope, asker: object = {}) => created.hold(scope, asker) };
  const answer = async (settle: (pending: Answer) => void) => {
    const pending = answers.shift();
    if (!pending) throw new Error('기다리는 요청이 없습니다.');
    settle(pending);
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    scopes,
    fetch,
    install,
    onExpire,
    onAnswered,
    session,
    succeed: () => answer((pending) => pending.resolve(snapshot)),
    fail: () => answer((pending) => pending.reject(new Error('끊김'))),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('createHeldScopes', () => {
  it('처음 잡으면 한 번 받아 넣고, 받는 동안 또 잡아도 같은 요청을 기다리며, 받은 뒤에는 바로 준비돼 있다', async () => {
    const { scopes, fetch, install, succeed } = setup();
    const first = scopes.hold(week);
    const second = scopes.hold(week);
    expect(first.ready).toBe(second.ready);
    expect(scopes.loaded()).toEqual([]);

    await succeed();
    await first.ready;
    expect(fetch.mock.calls).toEqual([[week]]);
    expect(install.mock.calls).toEqual([[snapshot]]);
    expect(scopes.loaded()).toEqual([week]);
    expect(scopes.hold(week).ready).toBe(true);
  });

  it('이미 답을 가진 범위는 묻지 않고 바로 준비돼 있고 받아 둔 범위로 치며, 그때 한 번 알린다. 답을 나중에 갖게 된 범위도 다시 잡을 때 같다 (T387)', async () => {
    let known: TaskScope[] = [detail];
    const { scopes, fetch, onExpire, onAnswered, fail } = setup(undefined, (scope) => known.includes(scope));
    expect(scopes.hold(detail).ready).toBe(true);
    expect(scopes.loaded()).toEqual([detail]);
    expect(onAnswered).toHaveBeenCalledTimes(1);

    const failed = scopes.hold(week);
    const seen = expect(failed.ready).rejects.toThrow('끊김');
    await fail();
    await seen;
    known = [week];
    expect(scopes.hold(week).ready).toBe(true);
    expect(scopes.loaded()).toEqual([detail, week]);
    expect(fetch.mock.calls).toEqual([[week]]);

    known = [];
    expect(scopes.hold(detail).ready).toBe(true);
    expect(scopes.hold(week).ready).toBe(true);
    expect(onAnswered).toHaveBeenCalledTimes(2);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('이미 답을 가져 묻지 않은 범위도 놓으면 gcTime 뒤에 버린다 (T387)', async () => {
    const { scopes, onExpire } = setup(undefined, () => true);
    scopes.hold(detail).release();
    await vi.advanceTimersByTimeAsync(GC_MS);
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(scopes.loaded()).toEqual([]);
  });

  it('스냅샷을 다 넣기 전에는 받아 둔 범위로 치지 않는다', async () => {
    const { scopes, install, succeed } = setup();
    const installing = Promise.withResolvers<void>();
    install.mockReturnValueOnce(installing.promise);
    const { ready } = scopes.hold(week);
    await succeed();
    expect(scopes.loaded()).toEqual([]);
    installing.resolve();
    await ready;
    expect(scopes.loaded()).toEqual([week]);
  });

  it('다시 읽으라고 하면 받는 중이던 범위는 모두 한 번 더 받아 넣은 뒤에야 받아 둔 범위로 친다. 이미 받아 둔 범위는 다시 받지 않는다 (T306)', async () => {
    const { scopes, fetch, install, succeed } = setup([board]);
    const opening = [scopes.hold(week).ready, scopes.hold(detail).ready];
    scopes.readPendingAgain();
    await succeed();
    await succeed();
    expect(scopes.loaded()).toEqual([board]);
    await succeed();
    await succeed();
    await Promise.all(opening);
    expect(scopes.loaded()).toEqual([board, week, detail]);
    expect(fetch.mock.calls).toEqual([[week], [detail], [week], [detail]]);
    expect(install).toHaveBeenCalledTimes(4);
  });

  it('받은 답을 넣는 중에 다시 읽으라고 해도 한 번 더 받는다 (T306)', async () => {
    const { scopes, fetch, install, succeed } = setup();
    const installing = Promise.withResolvers<void>();
    install.mockReturnValueOnce(installing.promise);
    const { ready } = scopes.hold(week);
    await succeed();
    scopes.readPendingAgain();
    installing.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(scopes.loaded()).toEqual([]);
    await succeed();
    await ready;
    expect(scopes.loaded()).toEqual([week]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('모두 놓은 뒤 gcTime이 지나면 버리고 한 번 알린다. 하나라도 잡고 있으면 버리지 않는다', async () => {
    const { scopes, onExpire, succeed } = setup();
    const first = scopes.hold(week);
    const second = scopes.hold(week);
    await succeed();
    first.release();
    await vi.advanceTimersByTimeAsync(GC_MS * 2);
    expect(scopes.loaded()).toEqual([week]);

    second.release();
    await vi.advanceTimersByTimeAsync(GC_MS - 1);
    expect(scopes.loaded()).toEqual([week]);
    expect(onExpire).not.toHaveBeenCalled();
    onExpire.mockImplementation(() => expect(scopes.covers(inWeek)).toBe(false));
    await vi.advanceTimersByTimeAsync(1);
    expect(scopes.loaded()).toEqual([]);
    await vi.advanceTimersByTimeAsync(GC_MS * 2);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('버리기 전에 다시 잡으면 다시 받지 않고, 놓은 때부터 새로 센다', async () => {
    const { scopes, fetch, onExpire, succeed } = setup();
    const first = scopes.hold(week);
    await succeed();
    first.release();
    await vi.advanceTimersByTimeAsync(GC_MS - 1);
    const again = scopes.hold(week);
    expect(again.ready).toBe(true);
    await vi.advanceTimersByTimeAsync(GC_MS * 2);
    expect(onExpire).not.toHaveBeenCalled();

    again.release();
    await vi.advanceTimersByTimeAsync(GC_MS - 1);
    expect(onExpire).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('받기에 실패하면 잡은 쪽에 알리고, 다음에 잡을 때 다시 받는다', async () => {
    const { scopes, fetch, install, succeed, fail } = setup();
    const failed = scopes.hold(week);
    const rejected = expect(failed.ready).rejects.toThrow('끊김');
    await fail();
    await rejected;
    expect(scopes.loaded()).toEqual([]);
    expect(install).not.toHaveBeenCalled();

    const retried = scopes.hold(week);
    await succeed();
    await retried.ready;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(scopes.loaded()).toEqual([week]);
  });

  describe('실패한 범위를 (T318)', () => {
    async function failedFor(asker: object) {
      const world = setup();
      const failed = world.scopes.hold(week, asker);
      const rejected = expect(failed.ready).rejects.toThrow('끊김');
      await world.fail();
      await rejected;
      return { ...world, failed };
    }

    it('같은 쪽이 되물으면 다시 받지 않고 그 실패를 준다', async () => {
      const asker = {};
      const { scopes, fetch } = await failedFor(asker);
      for (let i = 0; i < 3; i++) await expect(scopes.hold(week, asker).ready).rejects.toThrow('끊김');
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('다른 쪽이 물으면 새로 받고, 그 뒤에는 실패했던 쪽에도 준비돼 있다', async () => {
      const asker = {};
      const { scopes, fetch, succeed } = await failedFor(asker);
      const reopened = scopes.hold(week, {});
      await succeed();
      await reopened.ready;
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(scopes.hold(week, asker).ready).toBe(true);
    });

    it('같은 쪽이라도 다른 범위는 받는다', async () => {
      const asker = {};
      const { scopes, succeed } = await failedFor(asker);
      const other = scopes.hold(board, asker);
      await succeed();
      await other.ready;
      expect(scopes.loaded()).toEqual([board]);
    });

    it('되물은 것도 잡은 것으로 세고, 모두 놓으면 버린 뒤 새로 받는다', async () => {
      const asker = {};
      const { scopes, failed, fetch, onExpire } = await failedFor(asker);
      const again = scopes.hold(week, asker);
      await expect(again.ready).rejects.toThrow('끊김');
      failed.release();
      await vi.advanceTimersByTimeAsync(GC_MS * 2);
      expect(scopes.covers(inWeek)).toBe(true);
      again.release();
      await vi.advanceTimersByTimeAsync(GC_MS);
      expect(scopes.covers(inWeek)).toBe(false);
      expect(onExpire).toHaveBeenCalledTimes(1);
      scopes.hold(week, asker);
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });

  it('받는 동안 놓은 범위는 받은 때부터 gcTime 동안 둔다', async () => {
    const { scopes, onExpire, succeed } = setup();
    scopes.hold(week).release();
    await vi.advanceTimersByTimeAsync(GC_MS - 1);
    await succeed();
    await vi.advanceTimersByTimeAsync(GC_MS - 1);
    expect(scopes.loaded()).toEqual([week]);
    await vi.advanceTimersByTimeAsync(1);
    expect(scopes.loaded()).toEqual([]);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('받는 동안 놓았다 다시 잡은 범위는 버리지 않는다', async () => {
    const { scopes, onExpire } = setup();
    scopes.hold(week).release();
    scopes.hold(week);
    await vi.advanceTimersByTimeAsync(GC_MS * 2);
    expect(scopes.covers(inWeek)).toBe(true);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('비운 뒤에 온 답은 쓰지 않고, 같은 범위를 다시 잡으면 새로 받는다. 옛 놓기는 새 범위에 닿지 않는다', async () => {
    const { scopes, fetch, install, onExpire, succeed } = setup();
    const old = scopes.hold(week);
    scopes.clear();
    const fresh = scopes.hold(week);
    expect(fetch).toHaveBeenCalledTimes(2);
    await succeed();
    await old.ready;
    expect(install).not.toHaveBeenCalled();
    expect(scopes.loaded()).toEqual([]);

    await succeed();
    await fresh.ready;
    expect(install).toHaveBeenCalledTimes(1);
    old.release();
    await vi.advanceTimersByTimeAsync(GC_MS * 2);
    expect(scopes.loaded()).toEqual([week]);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('넣는 사이에 버려졌다 다시 잡힌 범위는, 넣기가 끝나면 받아 둔 것이 된다', async () => {
    const { scopes, fetch, install, succeed } = setup();
    const installing = Promise.withResolvers<void>();
    install.mockReturnValueOnce(installing.promise);
    const old = scopes.hold(week);
    await succeed();
    old.release();
    await vi.advanceTimersByTimeAsync(GC_MS);
    scopes.hold(week);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(scopes.loaded()).toEqual([]);

    installing.resolve();
    await old.ready;
    expect(scopes.loaded()).toEqual([week]);
  });

  it('비우면 버리기를 기다리던 것도 멈춘다', async () => {
    const { scopes, onExpire } = setup([week]);
    scopes.clear();
    expect(scopes.loaded()).toEqual([]);
    await vi.advanceTimersByTimeAsync(GC_MS * 2);
    expect(onExpire).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('받는 동안 놓은 범위도 비우면 타이머가 남지 않는다', () => {
    const { scopes } = setup();
    scopes.hold(week).release();
    scopes.clear();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('세션이 끝나면 답을 쓰지 않고, 놓아도 버리기를 기다리지 않는다', async () => {
    const { scopes, install, session, succeed } = setup();
    const { ready, release } = scopes.hold(week);
    session.abort();
    await succeed();
    await ready;
    expect(install).not.toHaveBeenCalled();
    release();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('처음부터 받은 범위는 다시 받지 않고, 아무도 잡지 않으면 gcTime 뒤에 버린다', async () => {
    const { scopes, fetch, onExpire } = setup([week, board]);
    expect(scopes.loaded()).toEqual([week, board]);
    expect(scopes.hold(week).ready).toBe(true);
    await vi.advanceTimersByTimeAsync(GC_MS);
    expect(scopes.loaded()).toEqual([week]);
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('놓은 범위도 버리기 전까지는 그 업무를 덮는다', async () => {
    const { scopes, succeed } = setup();
    const { release } = scopes.hold(week);
    await succeed();
    release();
    await vi.advanceTimersByTimeAsync(GC_MS - 1);
    expect(scopes.covers(inWeek)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(scopes.covers(inWeek)).toBe(false);
  });

  it('받는 중인 범위도 그 업무를 덮고, 잡지 않은 범위의 업무는 덮지 않는다', () => {
    const { scopes } = setup();
    expect(scopes.covers(inWeek)).toBe(false);
    scopes.hold(week);
    expect(scopes.covers(inWeek)).toBe(true);
    expect(scopes.covers({ ...inWeek, date: '2026-10-01' })).toBe(false);
    scopes.hold(board);
    expect(scopes.covers({ ...inWeek, date: '2026-10-01', projectId: 'p1' })).toBe(true);
  });
});
