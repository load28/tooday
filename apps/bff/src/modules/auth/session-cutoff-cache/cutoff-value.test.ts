import { describe, expect, it } from 'bun:test';
import {
  decodeSessionCutoff,
  encodeSessionCutoff,
  shouldReplaceCutoff,
} from '#bff/modules/auth/session-cutoff-cache/cutoff-value';
import { at, DELETED, NONE } from '#bff/modules/auth/session-cutoff-cache/testing';

describe('세션 cutoff 인코딩·단조 규칙', () => {
  it('왕복하고, 알 수 없는 값은 미스로 본다', () => {
    for (const value of [NONE, DELETED, at(0), at(1_700_000_000)]) {
      expect(decodeSessionCutoff(encodeSessionCutoff(value))).toEqual(value);
    }
    expect(decodeSessionCutoff(null)).toBeUndefined();
    expect(decodeSessionCutoff('garbage')).toBeUndefined();
    expect(decodeSessionCutoff('-1')).toBeUndefined();
  });

  it('삭제 표시는 최종이고, 더 이른 cutoff로는 후퇴하지 않는다', () => {
    expect(shouldReplaceCutoff(undefined, at(1))).toBe(true);
    expect(shouldReplaceCutoff(NONE, at(1))).toBe(true);
    expect(shouldReplaceCutoff(at(200), at(200))).toBe(true);
    expect(shouldReplaceCutoff(at(200), at(150))).toBe(false);
    expect(shouldReplaceCutoff(at(200), DELETED)).toBe(true);
    expect(shouldReplaceCutoff(DELETED, at(300))).toBe(false);
    expect(shouldReplaceCutoff(DELETED, NONE)).toBe(false);
  });
});
