import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { changePasswordRequestSchema, deleteAccountRequestSchema, loginRequestSchema, signupRequestSchema } from './index';

const accepts = (schema: v.GenericSchema, length: number, letter = 'a') => v.safeParse(schema, letter.repeat(length)).success;

describe('비밀번호 규칙', () => {
  it.each([
    ['가입', signupRequestSchema.entries.password],
    ['비밀번호 변경', changePasswordRequestSchema.entries.newPassword],
  ])('새 비밀번호는 8자부터 128자까지다: %s', (_name, schema) => {
    expect([7, 8, 128, 129].map((length) => accepts(schema, length))).toEqual([false, true, true, false]);
  });

  it.each([
    ['로그인', loginRequestSchema.entries.password],
    ['비밀번호 변경의 재확인', changePasswordRequestSchema.entries.currentPassword],
    ['계정 삭제의 재확인', deleteAccountRequestSchema.entries.password],
  ])('이미 정한 비밀번호는 비어 있지 않고 1024자까지다: %s', (_name, schema) => {
    expect([0, 1, 1024, 1025].map((length) => accepts(schema, length))).toEqual([false, true, true, false]);
  });

  it('한글도 글자 수로 센다', () => {
    const { password } = signupRequestSchema.entries;
    expect([7, 8, 128, 129].map((length) => accepts(password, length, '가'))).toEqual([false, true, true, false]);
    expect([1024, 1025].map((length) => accepts(loginRequestSchema.entries.password, length, '가'))).toEqual([true, false]);
  });

  it('풀어 쓴 한글을 합치지 않는다', () => {
    const decomposed = '비밀번호를바꾼다'.normalize('NFD');
    expect(v.parse(signupRequestSchema.entries.password, decomposed)).toBe(decomposed);
    expect(v.parse(loginRequestSchema.entries.password, decomposed)).toBe(decomposed);
  });

  it('앞뒤 공백을 다듬지 않는다', () => {
    expect(v.parse(signupRequestSchema.entries.password, '  secret  ')).toBe('  secret  ');
    expect(v.parse(changePasswordRequestSchema.entries.currentPassword, ' ')).toBe(' ');
  });
});
