import { inspect } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { getRouter } from '@/router';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

afterEach(() => {
  vi.unstubAllGlobals();
});

it('서버가 넘긴 상태가 스키마에 맞지 않으면 값 없이 칸과 규칙만 알린다 (T240)', async () => {
  const { hydrate } = getRouter().options;
  const hydrating = Promise.resolve().then(() => hydrate?.({ taskData: null, auth: 'mark-auth' } as never));
  const error: unknown = await hydrating.catch((reason: unknown) => reason);

  expect(error).toHaveProperty('message', expect.stringMatching(/^hydration 스키마에 맞지 않습니다: auth: /));
  expect(inspect(error, { depth: null, showHidden: true })).not.toContain('mark-');
});

it('화면이 준 가입 키를 바꾸지 않고 BFF에 보낸다 (T280)', async () => {
  const user = { id: 'u1', email: 'a@b.co', name: '홍 길동' };
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ result: { data: { user } } }),
  );
  vi.stubGlobal('fetch', fetchMock);
  const input = { email: user.email, name: user.name, password: 'password123', signupKey: crypto.randomUUID() };

  await getRouter().options.context.auth.commands.signup(input);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] ?? [];
  expect(String(url)).toMatch(/\/auth\.signup$/);
  expect(JSON.parse(String(init?.body))).toEqual(input);
});
