import { describe, expect, it, vi } from 'vitest';
import { createSyncedRows, type Stamped } from '@/entities/task/synced-rows';

type Row = { id: string; title: string };
type Rows = ReturnType<typeof createSyncedRows<Row>>;
type Sink = Parameters<Rows['attach']>[0];

function recordingSink() {
  const commits: string[][] = [];
  let writes: string[] = [];
  const sink: Sink = {
    begin: () => {
      writes = [];
    },
    write: (message) => {
      writes.push(
        'value' in message ? `${message.type} ${message.value.id}=${message.value.title}` : `${message.type} ${message.key}`,
      );
    },
    commit: () => {
      commits.push(writes);
      return true;
    },
  };
  return { sink, commits };
}

function attached(seed?: Stamped<Row>[]) {
  const rows = createSyncedRows<Row>();
  const { sink, commits } = recordingSink();
  rows.attach(sink, seed);
  return { rows, commits };
}

const at = (stamp: number, id: string): Stamped<Row> => ({ row: { id, title: `v${stamp}` }, stamp });

describe('createSyncedRows', () => {
  it('처음 온 행은 넣고, 더 새 행은 고치고, 같거나 옛 행은 버린다. 함께 받은 행은 한 번에 반영한다', async () => {
    const { rows, commits } = attached();
    await rows.apply([at(1, 'a'), at(0, 'b')]);
    await rows.apply([at(2, 'a'), at(0, 'b')]);
    await rows.apply([at(1, 'a')]);
    expect(commits).toEqual([[], ['insert a=v1', 'insert b=v0'], ['update a=v2']]);
  });

  it('지운 행은 늦게 온 옛 행으로 되살아나지 않고, 아직 받지 않은 행의 삭제도 기억한다', async () => {
    const { rows, commits } = attached([at(1, 'a')]);
    await rows.remove([
      { id: 'a', stamp: 3 },
      { id: 'b', stamp: 3 },
    ]);
    await rows.apply([at(2, 'a'), at(2, 'b')]);
    await rows.apply([at(4, 'a')]);
    expect(commits).toEqual([['insert a=v1'], ['delete a'], ['insert a=v4']]);
  });

  it('옛 삭제는 더 새 행을 지우지 않는다', async () => {
    const { rows, commits } = attached([at(5, 'a')]);
    await rows.remove([{ id: 'a', stamp: 4 }]);
    expect(rows.refs()).toEqual([{ id: 'a', stamp: 5 }]);
    expect(commits).toEqual([['insert a=v5']]);
  });

  it('잊은 행은 같은 stamp로도 다시 들어오고, 지운 행의 기억은 잊지 않는다', async () => {
    const { rows, commits } = attached([at(1, 'a'), at(1, 'b')]);
    await rows.remove([{ id: 'b', stamp: 3 }]);
    await rows.forget([
      { id: 'a', stamp: 1 },
      { id: 'b', stamp: 3 },
    ]);
    await rows.apply([at(1, 'a'), at(2, 'b')]);
    expect(commits).toEqual([['insert a=v1', 'insert b=v1'], ['delete b'], ['delete a'], ['insert a=v1']]);
    expect(rows.refs()).toEqual([{ id: 'a', stamp: 1 }]);
  });

  it('잊은 행은 늦게 온 옛 행으로 돌아오지 않고, 더 새 행으로는 돌아온다 (T333)', async () => {
    const { rows, commits } = attached([at(2, 'a')]);
    await rows.forget([{ id: 'a', stamp: 2 }]);
    await rows.apply([at(1, 'a')]);
    expect(rows.refs()).toEqual([]);
    await rows.apply([at(3, 'a')]);
    expect(commits).toEqual([['insert a=v2'], ['delete a'], ['insert a=v3']]);
  });

  it('새 행을 받지 않기로 해도 있던 행은 고치고, 받지 않은 행은 stamp를 기억해 옛 행은 버리고 같은 stamp부터 받는다 (T333)', async () => {
    const { rows, commits } = attached([at(1, 'a')]);
    await rows.apply([at(2, 'a'), at(2, 'b')], () => false);
    await rows.apply([at(1, 'b')]);
    expect(rows.refs()).toEqual([{ id: 'a', stamp: 2 }]);
    await rows.apply([at(2, 'b')]);
    expect(commits).toEqual([['insert a=v1'], ['update a=v2'], ['insert b=v2']]);
  });

  it('고른 뒤에 바뀌었거나 나갔다 다시 들어온 새 행은 잊지 않는다 (T305)', async () => {
    const { rows } = attached([at(1, 'a'), at(1, 'b'), at(1, 'c')]);
    const picked = rows.refs(({ id }) => id !== 'c');
    await rows.apply([at(2, 'a')]);
    await rows.forget(picked);
    expect(rows.refs()).toEqual([
      { id: 'a', stamp: 2 },
      { id: 'c', stamp: 1 },
    ]);
  });

  it('고를 때는 마지막으로 받은 값을 본다 (T305)', async () => {
    const { rows } = attached([at(1, 'a'), at(1, 'b')]);
    await rows.apply([at(2, 'a')]);
    expect(rows.refs(({ title }) => title === 'v2')).toEqual([{ id: 'a', stamp: 2 }]);
  });

  it('붙일 때마다 컬렉션에 남아 있던 행을 함께 받은 행으로 바꾼다', () => {
    const rows = createSyncedRows<Row>();
    const { sink } = recordingSink();
    const begin = vi.spyOn(sink, 'begin');
    rows.attach(sink, [at(1, 'a')]);
    rows.detach();
    rows.attach(sink);
    expect(begin.mock.calls).toEqual([[{ snapshot: true }], [{ snapshot: true }]]);
  });

  describe('도는 저장이 커밋을 붙잡으면 (T313)', () => {
    function attachedWhileSaving(seed: Stamped<Row>[]) {
      const rows = createSyncedRows<Row>();
      const { sink, commits } = recordingSink();
      const { begin, commit } = sink;
      const state = { saving: true };
      const kinds: ('바뀐 행' | '스냅샷')[] = [];
      sink.begin = (options) => {
        kinds.push(options?.snapshot ? '스냅샷' : '바뀐 행');
        begin(options);
      };
      sink.commit = () => {
        commit();
        return state.saving && kinds.at(-1) === '바뀐 행' ? new Promise<void>(() => {}) : true;
      };
      rows.attach(sink, seed);
      const since = commits.length;
      return { rows, state, committed: () => commits.slice(since).map((writes, i) => [kinds[since + i], ...writes]) };
    }

    it('넣고 빼고 잊은 것을 지금 있는 모든 행의 스냅샷으로 이어 바로 보인다', async () => {
      const { rows, committed } = attachedWhileSaving([at(1, 'a'), at(1, 'b'), at(1, 'c')]);
      await rows.apply([at(2, 'a'), at(2, 'd')]);
      await rows.remove([{ id: 'b', stamp: 2 }]);
      await rows.forget([{ id: 'c', stamp: 1 }]);
      expect(committed()).toEqual([
        ['바뀐 행', 'update a=v2', 'insert d=v2'],
        ['스냅샷', 'insert a=v2', 'insert b=v1', 'insert c=v1', 'insert d=v2'],
        ['바뀐 행', 'delete b'],
        ['스냅샷', 'insert a=v2', 'insert c=v1', 'insert d=v2'],
        ['바뀐 행', 'delete c'],
        ['스냅샷', 'insert a=v2', 'insert d=v2'],
      ]);
    });

    it('저장의 답은 바뀐 행만 넣고, 저장이 끝난 뒤에도 붙잡혀 있을 때만 스냅샷으로 보인다', async () => {
      const { rows, state, committed } = attachedWhileSaving([at(1, 'a'), at(1, 'b')]);
      rows.applyWithSave([at(2, 'a'), at(0, 'b')]);
      await rows.showHeld();
      state.saving = false;
      rows.applyWithSave([at(3, 'a')]);
      await rows.showHeld();
      expect(committed()).toEqual([
        ['바뀐 행', 'update a=v2'],
        ['바뀐 행'],
        ['스냅샷', 'insert a=v2', 'insert b=v1'],
        ['바뀐 행', 'update a=v3'],
        ['바뀐 행'],
      ]);
    });
  });

  it('떼어 낸 뒤에는 쓰지도 기억하지도 않고, 다시 붙이면 처음부터 시작한다', async () => {
    const { rows, commits } = attached([at(3, 'a')]);
    rows.detach();
    await rows.apply([at(9, 'a')]);
    rows.applyWithSave([at(9, 'a')]);
    await rows.showHeld();
    await rows.remove([{ id: 'a', stamp: 9 }]);
    expect(rows.refs()).toEqual([]);
    const next = recordingSink();
    rows.attach(next.sink);
    await rows.apply([at(1, 'a')]);
    expect(commits).toEqual([['insert a=v3']]);
    expect(next.commits).toEqual([[], ['insert a=v1']]);
  });

  it.each([
    { name: 'apply', change: (rows: Rows) => rows.apply([at(2, 'a')]) },
    { name: 'remove', change: (rows: Rows) => rows.remove([{ id: 'a', stamp: 2 }]) },
    { name: 'forget', change: (rows: Rows) => rows.forget([{ id: 'a', stamp: 1 }]) },
  ])('컬렉션이 반영을 마친 뒤에 끝난다 ($name)', async ({ change }) => {
    const rows = createSyncedRows<Row>();
    const { sink } = recordingSink();
    rows.attach(sink, [at(1, 'a')]);
    let settle = () => {};
    sink.commit = () =>
      new Promise((resolve) => {
        settle = () => resolve();
      });
    const done = vi.fn();
    const changing = change(rows).then(done);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).not.toHaveBeenCalled();
    settle();
    await changing;
    expect(done).toHaveBeenCalledTimes(1);
  });
});
