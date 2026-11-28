import { describe, expect, it } from 'bun:test';
import { changePasswordRequestSchema, deleteAccountRequestSchema } from '@tooday/shared';
import * as v from 'valibot';

const ok = (schema: v.GenericSchema, input: unknown) => v.safeParse(schema, input).success;

describe('계정 보호 계약 경계값 (T051 D, 스펙 v1.4)', () => {
  it('새 비밀번호는 8–128자', () => {
    const change = (newPassword: string) => ok(changePasswordRequestSchema, { currentPassword: 'x', newPassword });
    expect(change('a'.repeat(7))).toBe(false);
    expect(change('a'.repeat(8))).toBe(true);
    expect(change('a'.repeat(128))).toBe(true);
    expect(change('a'.repeat(129))).toBe(false);
  });

  it('현재 비밀번호(재확인)는 login과 같이 1–1024자 — 기존 장문 비밀번호 사용자가 잠기지 않게', () => {
    const change = (currentPassword: string) => ok(changePasswordRequestSchema, { currentPassword, newPassword: 'a'.repeat(8) });
    expect(change('')).toBe(false);
    expect(change('a')).toBe(true);
    expect(change('a'.repeat(1024))).toBe(true);
    expect(change('a'.repeat(1025))).toBe(false);

    expect(ok(deleteAccountRequestSchema, { password: '' })).toBe(false);
    expect(ok(deleteAccountRequestSchema, { password: 'a'.repeat(1024) })).toBe(true);
    expect(ok(deleteAccountRequestSchema, { password: 'a'.repeat(1025) })).toBe(false);
  });
});
