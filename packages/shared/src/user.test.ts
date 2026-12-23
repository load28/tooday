import { expect, test } from 'bun:test';
import { accountTag } from './user';

test('계정 표시는 주소에 사용자 id를 드러내지 않고, 거의 같은 때 만든 계정도 가른다 (T296)', () => {
  const [one, other] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
  expect(accountTag(one)).toMatch(/^[0-9a-f]{8}$/);
  expect(accountTag(one)).not.toBe(accountTag(other));
});
