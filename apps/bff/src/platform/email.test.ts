import { describe, expect, it } from 'bun:test';
import { normalizeEmail } from '#bff/platform/email';

describe('normalizeEmail', () => {
  it('앞뒤 공백을 없애고 소문자로 바꾼다', () => {
    expect(normalizeEmail(' User@Tooday.App ')).toBe('user@tooday.app');
  });
});
