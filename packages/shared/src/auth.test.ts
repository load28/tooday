import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import { refreshKeySchema, refreshRequestSchema } from './auth';

describe('refreshKeySchema (T267)', () => {
  it.each(['k'.repeat(43), 'aZ09._~-'.repeat(16)])('URL에 안전한 글자 43~128자를 받는다: %s', (key) => {
    expect(v.is(refreshKeySchema, key)).toBe(true);
  });

  it.each(['k'.repeat(42), 'k'.repeat(129), `${'k'.repeat(43)}\n`, `${'k'.repeat(43)}/`, ''])(
    '그 밖의 값은 거절한다: %j',
    (key) => {
      expect(v.is(refreshKeySchema, key)).toBe(false);
    },
  );

  it('갱신 요청에서 키는 없어도 된다', () => {
    expect(v.parse(refreshRequestSchema, {})).toEqual({});
  });
});
