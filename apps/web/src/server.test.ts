import { expect, it, vi } from 'vitest';

const start = vi.hoisted(() => ({ createStartHandler: vi.fn(), defaultStreamHandler: vi.fn() }));

vi.mock('@tanstack/react-start/server', () => ({ ...start, defineHandlerCallback: (callback: unknown) => callback }));
vi.mock('@tanstack/react-start/server-entry', () => ({ createServerEntry: (entry: unknown) => entry }));

it('화면을 그리기 전에 실패를 찍고, 받은 요청과 기본 렌더 결과를 그대로 넘긴다 (T243)', async () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  const handleRequest = vi.fn();
  const response = new Response('화면', { status: 500 });
  start.createStartHandler.mockReturnValue(handleRequest);
  start.defaultStreamHandler.mockResolvedValue(response);

  const { default: entry } = await import('@/server');
  expect(entry.fetch).toBe(handleRequest);

  const matches = [{ routeId: '/today', status: 'error', error: new Error('읽지 못했다') }];
  const context = {
    request: new Request('http://localhost/today'),
    router: { state: { matches } },
    responseHeaders: new Headers(),
  };
  const streamHandler = start.createStartHandler.mock.calls[0]?.[0];

  expect(await streamHandler(context)).toBe(response);
  expect(start.defaultStreamHandler.mock.calls).toEqual([[context]]);
  expect(start.defaultStreamHandler.mock.calls[0]?.[0]).toBe(context);
  expect(consoleError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"message":"ssr_route_failed"'));
  expect(consoleError.mock.invocationCallOrder[0]).toBeLessThan(start.defaultStreamHandler.mock.invocationCallOrder[0] ?? 0);
});
