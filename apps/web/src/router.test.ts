import { inspect } from 'node:util';
import { expect, it } from 'vitest';
import { getRouter } from '@/router';

it('서버가 넘긴 상태가 스키마에 맞지 않으면 값 없이 칸과 규칙만 알린다 (T240)', async () => {
  const { hydrate } = getRouter().options;
  const hydrating = Promise.resolve().then(() => hydrate?.({ taskData: null, auth: 'mark-auth' } as never));
  const error: unknown = await hydrating.catch((reason: unknown) => reason);

  expect(error).toHaveProperty('message', expect.stringMatching(/^hydration 스키마에 맞지 않습니다: auth: /));
  expect(inspect(error, { depth: null, showHidden: true })).not.toContain('mark-');
});
