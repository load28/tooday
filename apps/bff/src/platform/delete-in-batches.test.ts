import { describe, expect, it } from 'bun:test';
import { type BatchedDeletion, type DeletedCounts, deleteInBatches, hasDeleted } from '#bff/platform/delete-in-batches';

function scripted(batches: DeletedCounts[]) {
  const limits: number[] = [];
  const deleteBatch = async (limit: number): Promise<DeletedCounts> => {
    limits.push(limit);
    const batch = batches[limits.length - 1];
    if (batch === undefined) throw new Error('더 부르지 않아야 한다');
    return batch;
  };
  return { deleteBatch, limits };
}

const CASES: ({ name: string; batches: DeletedCounts[] } & BatchedDeletion)[] = [
  { name: '지울 것이 없다', batches: [{ a: 0 }], deleted: { a: 0 }, finished: true },
  { name: '덜 찬 배치에서 끝난다', batches: [{ a: 2 }, { a: 1 }], deleted: { a: 3 }, finished: true },
  { name: '딱 차면 빈 배치를 한 번 더 본다', batches: [{ a: 2 }, { a: 0 }], deleted: { a: 2 }, finished: true },
  { name: '배치 수에 닿으면 끝나지 않은 것이다', batches: [{ a: 2 }, { a: 2 }, { a: 2 }], deleted: { a: 6 }, finished: false },
  { name: '마지막 배치가 덜 차면 끝난 것이다', batches: [{ a: 2 }, { a: 2 }, { a: 1 }], deleted: { a: 5 }, finished: true },
  {
    name: '뒤 종류만 차도 계속한다',
    batches: [
      { a: 0, b: 2 },
      { a: 1, b: 1 },
    ],
    deleted: { a: 1, b: 3 },
    finished: true,
  },
  {
    name: '앞 종류만 차도 계속한다',
    batches: [
      { a: 2, b: 0 },
      { a: 0, b: 0 },
    ],
    deleted: { a: 2, b: 0 },
    finished: true,
  },
];

describe('deleteInBatches', () => {
  it.each(CASES)('$name', async ({ batches, deleted, finished }) => {
    const { deleteBatch, limits } = scripted(batches);
    expect(await deleteInBatches(deleteBatch, { batchSize: 2, maxBatches: 3 })).toEqual({ deleted, finished });
    expect(limits).toEqual(batches.map(() => 2));
  });

  it('기본은 5,000행씩 100번까지다', async () => {
    const limits: number[] = [];
    const result = await deleteInBatches(async (limit) => {
      limits.push(limit);
      return { a: limit };
    });
    expect(result).toEqual({ deleted: { a: 500_000 }, finished: false });
    expect(limits).toEqual(Array(100).fill(5_000));
  });

  it('도중에 실패하면 그 오류로 끝나고 더 지우지 않는다', async () => {
    let calls = 0;
    const failing = deleteInBatches(
      async () => {
        calls += 1;
        if (calls === 2) throw new Error('db down');
        return { a: 2 };
      },
      { batchSize: 2, maxBatches: 3 },
    );
    await expect(failing).rejects.toThrow('db down');
    expect(calls).toBe(2);
  });

  it('hasDeleted는 한 종류라도 지웠는지 본다', () => {
    expect(hasDeleted({ a: 0, b: 0 })).toBe(false);
    expect(hasDeleted({ a: 1, b: 0 })).toBe(true);
    expect(hasDeleted({ a: 0, b: 1 })).toBe(true);
  });
});
