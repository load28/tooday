import { afterEach, expect, it, vi } from 'vitest';
import entry from '@/server';

const start = vi.hoisted(() => {
  const handleRequest = vi.fn();
  return { handleRequest, createStartHandler: vi.fn((_callback: unknown) => handleRequest), defaultStreamHandler: vi.fn() };
});

vi.mock('@tanstack/react-start/server', () => ({ ...start, defineHandlerCallback: (callback: unknown) => callback }));
vi.mock('@tanstack/react-start/server-entry', () => ({ createServerEntry: (entry: unknown) => entry }));

const streamHandler = start.createStartHandler.mock.calls[0]?.[0] as (context: unknown) => Promise<Response>;

afterEach(() => {
  vi.restoreAllMocks();
});

it('모든 요청을 이 앱의 렌더 콜백으로 처리한다 (T243)', () => {
  expect(entry.fetch).toBe(start.handleRequest);
});

it.each(['GET', 'HEAD'])(
  '%s: 화면을 그리기 전에 실패를 찍고, 받은 요청과 기본 렌더 결과를 그대로 넘긴다 (T243)',
  async (method) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = new Response('화면', { status: 500 });
    start.defaultStreamHandler.mockReset().mockResolvedValue(response);
    const matches = [
      { routeId: '__root__', status: 'success' },
      { routeId: '/_app', status: 'error', error: new Error('읽지 못했다') },
      { routeId: '/_app/today', status: 'pending' },
    ];
    const context = {
      request: new Request('http://localhost/today', { method }),
      router: { state: { matches } },
      responseHeaders: new Headers(),
    };

    expect(await streamHandler(context)).toBe(response);
    expect(start.defaultStreamHandler).toHaveBeenCalledOnce();
    expect(start.defaultStreamHandler.mock.calls[0]?.[0]).toBe(context);
    expect(consoleError).toHaveBeenCalledOnce();
    expect(JSON.parse(consoleError.mock.calls[0]?.[0])).toMatchObject({
      message: 'ssr_route_failed',
      routeId: '/_app/today',
      failedRouteId: '/_app',
    });
    expect(consoleError.mock.invocationCallOrder[0]).toBeLessThan(start.defaultStreamHandler.mock.invocationCallOrder[0] ?? 0);
  },
);
