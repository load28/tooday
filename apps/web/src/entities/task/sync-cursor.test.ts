import { describe, expect, it } from 'vitest';
import { createSyncCursor } from '@/entities/task/sync-cursor';

describe('createSyncCursor', () => {
  it('첫 스냅샷에서 시작하고, 더 이른 스냅샷이 들어오면 그 자리로 물러나며, 더 늦은 스냅샷으로는 나아가지 않는다', () => {
    const cursor = createSyncCursor(null);
    expect(cursor.current()).toBeNull();
    expect([5, 5, 9, 3].map((seq) => [cursor.installed(seq), cursor.current()])).toEqual([
      [false, 5],
      [false, 5],
      [false, 5],
      [true, 3],
    ]);
  });

  it.each([
    { name: '아무것도 들어오지 않으면 읽은 데까지 간다', installed: [], reached: 9, hasMore: false },
    { name: '더 늦은 스냅샷은 막지 않는다', installed: [12], reached: 9, hasMore: false },
    { name: '들어온 스냅샷 가운데 가장 이른 것까지만 가고 더 당길 것이 남는다', installed: [8, 6, 7], reached: 6, hasMore: true },
    { name: '출발한 자리보다 이른 스냅샷이면 그리로 물러나고 더 당길 것이 남는다', installed: [2], reached: 2, hasMore: true },
  ])('당기는 사이 $name', async ({ installed, reached, hasMore }) => {
    const cursor = createSyncCursor(4);
    const pulled = await cursor.advance(async (from) => {
      expect(from).toBe(4);
      for (const seq of installed) cursor.installed(seq);
      return { cursor: 9, hasMore: false };
    });
    expect([pulled, cursor.current()]).toEqual([{ hasMore }, reached]);
  });

  it('읽은 쪽에 남은 것이 있으면 다 읽은 데까지 갔어도 그대로 알린다', async () => {
    const cursor = createSyncCursor(4);
    expect(await cursor.advance(async () => ({ cursor: 9, hasMore: true }))).toEqual({ hasMore: true });
    expect(cursor.current()).toBe(9);
  });

  it('앞서 들어온 스냅샷은 다음 당기기를 막지 않는다', async () => {
    const cursor = createSyncCursor(null);
    cursor.installed(3);
    expect(await cursor.advance(async () => ({ cursor: 9, hasMore: false }))).toEqual({ hasMore: false });
    expect(cursor.current()).toBe(9);
  });

  it('당기기가 실패하면 나아가지 않고, 그사이 물러난 자리는 남는다', async () => {
    const cursor = createSyncCursor(4);
    const failed = cursor.advance(async () => {
      cursor.installed(2);
      throw new Error('503');
    });
    await expect(failed).rejects.toThrow('503');
    expect(cursor.current()).toBe(2);
  });
});
