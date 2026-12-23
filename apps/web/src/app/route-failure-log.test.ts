import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { format, inspect } from 'node:util';
import {
  type AnyRouter,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  notFound,
  redirect,
} from '@tanstack/react-router';
import { TRPCClientError } from '@trpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logRouteFailure } from '@/app/route-failure-log';
import { getRouter } from '@/router';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));
const request = vi.hoisted(() => ({ router: undefined as unknown }));
vi.mock('@tanstack/react-start', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRouterInstance: () => request.router,
}));

const REQUEST_ID = 'req-sample-0001';
const TIME = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const STACK = expect.stringContaining('읽지 못했다');
const MARK = /mark-[a-z]+/g;

const marksIn = (text: string): string[] => [...new Set(text.match(MARK) ?? [])].sort();
const printed = (value: unknown): string => inspect(value, { depth: null, showHidden: true, getters: true });

const servers: Server[] = [];
const cleanups: (() => Promise<unknown>)[] = [];

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  await Promise.all(servers.splice(0).map(close));
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function loadOnServer<TRouter extends AnyRouter>(router: TRouter): Promise<TRouter> {
  expect(router.isServer).toBe(true);
  await router.load();
  return router;
}

function linesFor(router: AnyRouter): string[] {
  const consoleError = vi.mocked(console.error);
  consoleError.mockClear();
  logRouteFailure(router.state.matches);
  return consoleError.mock.calls.map((args) => format(...args));
}

function recordFor(router: AnyRouter): unknown {
  const lines = linesFor(router);
  expect(lines).toHaveLength(1);
  const [line = ''] = lines;
  expect(line).not.toContain('\n');
  expect(marksIn(line)).toEqual([]);
  return JSON.parse(line);
}

const throwing = (error: Error, field: 'message' | 'stack' | 'cause'): Error =>
  Object.defineProperty(error, field, {
    get() {
      throw new Error('mark-getter');
    },
  });

const holding = (error: Error, field: 'stack' | 'name', value: unknown): Error => Object.defineProperty(error, field, { value });

type Step = () => Promise<void>;
type Steps = { beforeLoad?: Step; parentLoader?: Step; loader?: Step };

const fail =
  (error: unknown): Step =>
  () =>
    Promise.reject(error);

function openItem({ beforeLoad, parentLoader, loader }: Steps, path = '/items/mark-item?q=mark-query') {
  const root = createRootRoute();
  const parent = createRoute({ getParentRoute: () => root, id: '_parent', beforeLoad, loader: parentLoader });
  const item = createRoute({ getParentRoute: () => parent, path: '/items/$itemId', loader });
  const routeTree = root.addChildren([parent.addChildren([item])]);
  return loadOnServer(createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) }));
}

const PARENT = '/_parent';
const ITEM = '/_parent/items/$itemId';

describe('화면 준비 실패 로그 (T243)', () => {
  it.each([
    { name: '화면의 loader', steps: { loader: fail(new Error('읽지 못했다')) }, failedRouteId: ITEM },
    { name: '부모의 beforeLoad', steps: { beforeLoad: fail(new Error('읽지 못했다')) }, failedRouteId: PARENT },
    {
      name: '부모와 화면의 loader가 함께',
      steps: { parentLoader: fail(new Error('읽지 못했다')), loader: fail(new Error('다른 실패')) },
      failedRouteId: PARENT,
    },
  ])('$name 실패하면 요청한 화면과 실패한 라우트를 한 줄로 남긴다', async ({ steps, failedRouteId }) => {
    expect(recordFor(await openItem(steps))).toStrictEqual({
      level: 'error',
      time: TIME,
      message: 'ssr_route_failed',
      routeId: ITEM,
      failedRouteId,
      field_message: '읽지 못했다',
      stack: expect.stringMatching(/^Error: 읽지 못했다\n\s+at /),
    });
  });

  it.each([
    { name: '성공', steps: {} },
    { name: '화면이 던진 404', steps: { loader: fail(notFound()) } },
    { name: '없는 주소의 404', steps: {}, path: '/nope' },
    { name: '리다이렉트', steps: { beforeLoad: fail(redirect({ href: '/login' })) } },
  ])('$name: 남기지 않는다', async ({ steps, path }) => {
    expect(linesFor(await openItem(steps, path))).toEqual([]);
  });

  it('주소와 오류에 달린 값은 남기지 않고 원인의 이름과 코드만 남긴다', async () => {
    const cause = Object.assign(new TypeError('mark-cause'), { code: 'E_SAMPLE' });
    const error = Object.assign(new Error('읽지 못했다', { cause }), { input: 'mark-input', issues: [{ input: 'mark-issue' }] });
    const router = await openItem({ loader: fail(error) });

    expect(marksIn(printed(error))).toEqual(['mark-cause', 'mark-input', 'mark-issue']);
    expect(marksIn(printed(router.state.matches.map(({ params, search }) => ({ params, search }))))).toEqual([
      'mark-item',
      'mark-query',
    ]);
    expect(recordFor(router)).toStrictEqual({
      level: 'error',
      time: TIME,
      message: 'ssr_route_failed',
      routeId: ITEM,
      failedRouteId: ITEM,
      field_message: '읽지 못했다',
      stack: expect.any(String),
      causes: 'TypeError(E_SAMPLE)',
    });
  });

  it('응답이 달린 tRPC 오류가 와도 응답은 남기지 않는다', async () => {
    const meta = { response: { headers: 'mark-header' }, responseJSON: 'mark-body' };
    const error = new TRPCClientError('읽지 못했다', { meta });

    expect(marksIn(printed(error))).toEqual(['mark-body', 'mark-header']);
    expect(recordFor(await openItem({ loader: fail(error) }))).toStrictEqual({
      level: 'error',
      time: TIME,
      message: 'ssr_route_failed',
      routeId: ITEM,
      failedRouteId: ITEM,
      field_message: '읽지 못했다',
      stack: expect.any(String),
    });
  });

  it.each([
    { name: 'undefined', value: undefined, text: 'undefined' },
    { name: '문자열', value: '읽지 못했다', text: '읽지 못했다' },
    { name: '프로토타입 없는 객체', value: Object.create(null), text: '[unprintable object]' },
    { name: '문구를 읽으면 던지는 Error', value: throwing(new Error(), 'message'), text: '[unprintable object]' },
  ])('$name: 무엇을 던져도 한 줄을 남긴다', async ({ value, text }) => {
    expect(recordFor(await openItem({ loader: fail(value) }))).toMatchObject({ failedRouteId: ITEM, field_message: text });
  });

  const withCause = () => new Error('읽지 못했다', { cause: new TypeError() });
  const causedBy = (name: unknown) => new Error('읽지 못했다', { cause: holding(new TypeError(), 'name', name) });
  const circular: Record<string, unknown> = { input: 'mark-input' };
  circular.self = circular;
  const badCauses = { httpStatus: 500, requestId: REQUEST_ID, causes: 1n };

  it.each([
    { name: '스택을 읽을 때 던지면', error: throwing(withCause(), 'stack'), kept: { causes: 'TypeError' } },
    { name: '스택이 BigInt면', error: holding(withCause(), 'stack', 1n), kept: { causes: 'TypeError' } },
    { name: '스택이 글자의 배열이면', error: holding(withCause(), 'stack', ['mark-stack']), kept: { causes: 'TypeError' } },
    { name: '스택이 자기를 가리키는 객체면', error: holding(withCause(), 'stack', circular), kept: { causes: 'TypeError' } },
    { name: '원인을 읽을 때 던지면', error: throwing(withCause(), 'cause'), kept: { stack: STACK } },
    { name: '원인의 이름이 BigInt면', error: causedBy(1n), kept: { stack: STACK } },
    { name: '원인의 이름이 자기를 가리키는 객체면', error: causedBy(circular), kept: { stack: STACK } },
    {
      name: 'tRPC 오류의 원인 칸이 BigInt면',
      error: new TRPCClientError('읽지 못했다', { meta: badCauses }),
      kept: { stack: STACK, httpStatus: 500, requestId: REQUEST_ID },
    },
  ])('$name 그 칸만 빼고 남긴다', async ({ error, kept }) => {
    expect(recordFor(await openItem({ loader: fail(error) }))).toStrictEqual({
      level: 'error',
      time: TIME,
      message: 'ssr_route_failed',
      routeId: ITEM,
      failedRouteId: ITEM,
      field_message: '읽지 못했다',
      ...kept,
    });
  });
});

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

const TASK_ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';
const USER = { id: 'mark-user', email: 'mark-email@example.com', name: 'mark-name' };

const brokenTaskBff: RequestListener = (request, response) => {
  const signedIn = request.url?.startsWith('/trpc/auth.getCurrentUser');
  const failure = {
    message: 'BFF가 보낸 문구',
    code: -32603,
    data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, path: 'task.snapshot', extra: 'mark-data' },
  };
  response.writeHead(signedIn ? 200 : 500, {
    'content-type': 'application/json',
    'set-cookie': 'sample=mark-cookie',
    'x-request-id': REQUEST_ID,
  });
  response.end(JSON.stringify(signedIn ? { result: { data: { user: USER } } } : { error: failure }));
};

async function openScreen(bffUrl: string, path: string) {
  vi.stubEnv('BFF_INTERNAL_URL', bffUrl);
  const router = getRouter();
  request.router = router;
  const { auth, taskCacheSession } = router.options.context;
  cleanups.push(() => Promise.all([taskCacheSession.clear(), auth.dispose()]));
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) });
  return loadOnServer(router);
}

describe('앱 화면이 BFF 때문에 실패했을 때의 로그 (T243)', () => {
  it('BFF가 답한 실패는 HTTP 상태와 요청 id를 남긴다', async () => {
    const router = await openScreen(await listen(brokenTaskBff), `/tasks/${TASK_ID}?q=mark-query`);
    const record = recordFor(router);

    expect(JSON.stringify(record)).not.toContain(TASK_ID);
    expect(record).toStrictEqual({
      level: 'error',
      time: TIME,
      message: 'ssr_route_failed',
      routeId: '/_app/tasks/$taskId',
      failedRouteId: '/_app/tasks/$taskId',
      field_message: 'BFF가 보낸 문구',
      stack: expect.stringContaining('BFF가 보낸 문구'),
      httpStatus: 500,
      requestId: REQUEST_ID,
    });
  });

  it('BFF에 연결하지 못하면 원인의 이름과 코드를 남긴다', async () => {
    const bffUrl = await listen(brokenTaskBff);
    await Promise.all(servers.splice(0).map(close));

    expect(recordFor(await openScreen(bffUrl, '/today'))).toStrictEqual({
      level: 'error',
      time: TIME,
      message: 'ssr_route_failed',
      routeId: '/_app/_tabs/today',
      failedRouteId: '/_app',
      field_message: 'fetch failed',
      stack: expect.stringContaining('fetch failed'),
      causes: 'TypeError ← Error(ECONNREFUSED)',
    });
  });
});
