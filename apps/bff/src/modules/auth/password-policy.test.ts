import { describe, expect, it } from 'bun:test';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '@tooday/shared';
import { COMMON_PASSWORDS } from '#bff/modules/auth/common-passwords';
import { assertPasswordAllowed, isCommonPassword, isEmailLocalPart } from '#bff/modules/auth/password-policy';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

describe('흔한 비밀번호 목록', () => {
  it('정확히 10,000개이고 모두 정책 길이 안의 소문자 ASCII다', () => {
    expect(COMMON_PASSWORDS.size).toBe(10_000);
    for (const word of COMMON_PASSWORDS) {
      expect(word.length).toBeGreaterThanOrEqual(MIN_PASSWORD_LENGTH);
      expect(word.length).toBeLessThanOrEqual(MAX_PASSWORD_LENGTH);
      expect(word).toBe(word.toLowerCase());
      expect(word).toMatch(/^[\x21-\x7e]+$/);
    }
  });

  it('대표적인 흔한 비밀번호를 대소문자와 상관없이 잡는다', () => {
    for (const weak of ['password1', 'PASSWORD1', 'Password123', '12345678', 'qwertyuiop', 'iloveyou', 'Football1']) {
      expect(isCommonPassword(weak)).toBe(true);
    }
    expect(isCommonPassword('PassWord1')).toBe(true);
  });

  it('흔하지 않은 비밀번호는 통과시킨다', () => {
    for (const ok of ['correct-horse-battery', 'tooday-pass-123', 'x7Q!mZ2#rT9v']) {
      expect(isCommonPassword(ok)).toBe(false);
    }
  });
});

describe('이메일 로컬파트', () => {
  it('@ 앞부분과 대소문자 무시하고 같을 때만 true', () => {
    expect(isEmailLocalPart('alice-wonderland', 'Alice-Wonderland@Example.com')).toBe(true);
    expect(isEmailLocalPart('alice-wonderland1', 'alice-wonderland@example.com')).toBe(false);
    expect(isEmailLocalPart('example.com', 'alice@example.com')).toBe(false);
    expect(isEmailLocalPart('anything', null)).toBe(false);
    expect(isEmailLocalPart('', '@example.com')).toBe(false);
  });
});

describe('assertPasswordAllowed', () => {
  const thrown = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      return error;
    }
    return null;
  };

  it('흔한 비밀번호나 이메일 로컬파트와 같으면 PASSWORD_TOO_COMMON을 던진다', () => {
    for (const password of ['password1', 'tooday-handle-99']) {
      const error = thrown(() => assertPasswordAllowed({ password, email: 'tooday-handle-99@tooday.app' }));
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe(DOMAIN_ERROR_CODES.PASSWORD_TOO_COMMON);
    }
  });

  it('그 밖의 비밀번호는 던지지 않는다', () => {
    expect(thrown(() => assertPasswordAllowed({ password: 'correct-horse-battery', email: 'a@tooday.app' }))).toBeNull();
  });
});
