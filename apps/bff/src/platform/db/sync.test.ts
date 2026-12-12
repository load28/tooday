import { describe, expect, it } from 'bun:test';
import { syncPageEnd } from '#bff/platform/db/sync';

describe('syncPageEnd', () => {
  it('뒤에 seq가 더 있으면 limit번째 seq에서 끊는다', () => {
    expect(syncPageEnd([1, 2, 3], 2)).toBe(2);
    expect(syncPageEnd([1, 2], 2)).toBeUndefined();
  });

  it('두 테이블에서 따로 읽어 섞인 순서도 seq 순으로 센다', () => {
    expect(syncPageEnd([5, 6, 7, 1, 4, 8], 2)).toBe(4);
  });

  it('같은 seq는 한 번으로 센다', () => {
    expect(syncPageEnd([1, 2, 1], 2)).toBeUndefined();
    expect(syncPageEnd([1, 1, 2, 3], 2)).toBe(2);
  });
});
