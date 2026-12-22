import { describe, expect, it } from 'vitest';
import { createSyncedRows } from '@/entities/task/synced-rows';

type Row = { id: string; title: string };

function attached(seed: { row: Row; stamp: number }[] = []) {
  const commits: string[][] = [];
  let writes: string[] = [];
  const rows = createSyncedRows<Row>();
  const sink = {
    begin: () => {
      writes = [];
    },
    write: (message: { type: string; value?: Row; key?: string }) => {
      writes.push(`${message.type} ${message.value ? `${message.value.id}=${message.value.title}` : message.key}`);
    },
    commit: async () => {
      commits.push(writes);
    },
  };
  rows.attach(sink as unknown as Parameters<typeof rows.attach>[0], seed);
  return { rows, commits, sink: sink as unknown as Parameters<typeof rows.attach>[0] };
}
const at = (stamp: number, id: string, title = 'v') => ({ row: { id, title: `${title}${stamp}` }, stamp });

describe('createSyncedRows', () => {
  it('처음 온 행은 넣고, 더 새 행은 고치고, 같거나 옛 행은 버린다. 한 번에 받은 것은 한 번에 반영한다', async () => {
    const { rows, commits } = attached();
    await rows.apply([at(1, 'a'), at(0, 'b')]);
    await rows.apply([at(2, 'a'), at(0, 'b')]);
    await rows.apply([at(1, 'a')]);
    expect(commits).toEqual([['insert a=v1', 'insert b=v0'], ['update a=v2']]);
  });

  it('지워진 행은 늦게 온 옛 행으로 되살아나지 않고, 아직 받지 않은 행의 삭제도 기억한다', async () => {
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
    expect(rows.has('a')).toBe(true);
    expect(commits).toEqual([['insert a=v5']]);
  });

  it('잊은 행은 같은 stamp로도 다시 들어오고, 지워진 행의 기억은 잊지 않는다', async () => {
    const { rows, commits } = attached([at(1, 'a'), at(1, 'b')]);
    await rows.remove([{ id: 'b', stamp: 3 }]);
    await rows.forget(['a', 'b']);
    await rows.apply([at(1, 'a'), at(2, 'b')]);
    expect(commits).toEqual([['insert a=v1', 'insert b=v1'], ['delete b'], ['delete a'], ['insert a=v1']]);
    expect(rows.ids()).toEqual(['a']);
  });

  it('떼어 낸 뒤에는 쓰지 않고, 다시 붙이면 기억 없이 시작한다', async () => {
    const { rows, commits, sink } = attached([at(3, 'a')]);
    rows.detach();
    await rows.apply([at(9, 'a')]);
    expect(rows.has('a')).toBe(false);
    rows.attach(sink);
    await rows.apply([at(1, 'a')]);
    expect(commits).toEqual([['insert a=v3'], ['insert a=v1']]);
  });
});
