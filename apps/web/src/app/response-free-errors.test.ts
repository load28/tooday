import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import type { AppRouter } from '@tooday/bff';
import { APP_ERROR_CODES } from '@tooday/shared';
import { createTRPCClient, httpLink, TRPCClientError } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { retryIdempotent } from '@/app/idempotent-retry';
import { responseFreeErrors, withoutResponse } from '@/app/response-free-errors';
import { createTestTrpc } from '@/app/trpc.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { appErrorCodeOf, hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/trpc-error';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const REQUEST_ID = 'req-sample-0001';
const RESPONSE_HEADERS = {
  'content-type': 'application/json',
  'set-cookie': 'sample=mark-cookie',
  'x-sample': 'mark-header',
  'x-request-id': REQUEST_ID,
};
const INPUT = { kind: 'project', projectId: 'mark-input' } as const;
const MARK = /mark-[a-z]+/g;

const servers: Server[] = [];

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

function clientsFor(bffUrl: string) {
  vi.stubEnv('BFF_INTERNAL_URL', bffUrl);
  return {
    rpc: createTestTrpc().rpcFor('u1'),
    plain: createTRPCClient<AppRouter>({ links: [httpLink({ url: `${bffUrl}/trpc` })] }),
  };
}

const respond =
  (status: number, body: string, headers: Record<string, string> = RESPONSE_HEADERS): RequestListener =>
  (_request, response) => {
    response.writeHead(status, headers);
    response.end(body);
  };

const trpcFailure = (code: string, httpStatus: number, appCode?: string): string =>
  JSON.stringify({
    error: {
      message: 'BFF가 보낸 문구',
      code: -32000,
      data: { code, httpStatus, path: 'task.snapshot', appCode, extra: 'mark-data' },
      extra: 'mark-shape',
    },
    extra: 'mark-body',
  });

const thrownBy = (call: Promise<unknown>): Promise<unknown> =>
  call.then(
    () => {
      throw new Error('요청이 성공했습니다.');
    },
    (error: unknown) => error,
  );

const printed = (value: unknown): string => inspect(value, { depth: null, showHidden: true, getters: true });
const marksIn = (text: string): string[] => [...new Set(text.match(MARK) ?? [])].sort();

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map(close));
});

describe('웹이 던지는 tRPC 오류 (T240)', () => {
  it.each([
    { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, appCode: undefined },
    { code: 'UNAUTHORIZED', httpStatus: 401, appCode: APP_ERROR_CODES.UNAUTHENTICATED },
    { code: 'PRECONDITION_FAILED', httpStatus: 412, appCode: APP_ERROR_CODES.SYNC_CURSOR_EXPIRED },
  ])('BFF의 $httpStatus 오류는 메시지, 정해진 코드, 상태와 요청 id만 남긴다', async ({ code, httpStatus, appCode }) => {
    const bffUrl = await listen(respond(httpStatus, trpcFailure(code, httpStatus, appCode)));
    const { rpc, plain } = clientsFor(bffUrl);

    const before = printed(await thrownBy(plain.task.snapshot.query(INPUT)));
    expect(marksIn(before)).toEqual(['mark-body', 'mark-cookie', 'mark-data', 'mark-header', 'mark-input', 'mark-shape']);
    expect(before).toContain(bffUrl);

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(marksIn(printed(error))).toEqual([]);
    expect(printed(error)).not.toContain(bffUrl);
    expect(error).toBeInstanceOf(TRPCClientError);
    expect(error).toMatchObject({
      message: 'BFF가 보낸 문구',
      shape: { message: 'BFF가 보낸 문구', code: -32000 },
      data: { code, httpStatus, path: 'task.snapshot', appCode },
    });
    expect(error).toHaveProperty('meta', { httpStatus, requestId: REQUEST_ID, causes: undefined });
  });

  it('요청 id의 형식이 틀리면 남기지 않는다', async () => {
    const headers = { ...RESPONSE_HEADERS, 'x-request-id': 'mark-request id' };
    const { rpc } = clientsFor(await listen(respond(500, trpcFailure('INTERNAL_SERVER_ERROR', 500), headers)));

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(marksIn(printed(error))).toEqual([]);
    expect(error).toHaveProperty('meta', { httpStatus: 500, requestId: undefined, causes: undefined });
  });

  it('브라우저에서도 같은 것만 남긴다', async () => {
    vi.stubGlobal('window', {});
    const { rpc } = clientsFor(await listen(respond(500, trpcFailure('INTERNAL_SERVER_ERROR', 500))));

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(marksIn(printed(error))).toEqual([]);
    expect(error).toHaveProperty('message', 'BFF가 보낸 문구');
  });

  it.each([
    { name: 'JSON이 아닌 200의 짧은 본문', handler: respond(200, 'mark-body'), causes: 'SyntaxError' },
    { name: 'JSON이 아닌 502의 긴 본문', handler: respond(502, `mark-body ${'x'.repeat(200)}`), causes: 'SyntaxError' },
    {
      name: 'BFF가 tRPC 밖에서 보낸 403',
      handler: respond(403, '{"error":{"code":"FORBIDDEN_ORIGIN","message":"mark-body"}}'),
      httpStatus: 403,
      causes: 'Error',
    },
    {
      name: 'BFF가 tRPC 밖에서 보낸 500',
      handler: respond(500, '{"error":{"code":"INTERNAL","message":"mark-body"}}'),
      httpStatus: 500,
      causes: 'Error',
    },
    { name: '앞단이 보낸 JSON 503', handler: respond(503, '{"message":"mark-body"}'), httpStatus: 503, causes: 'Error' },
    {
      name: '메시지가 문자열이 아닌 오류 JSON',
      handler: respond(500, '{"error":{"code":1,"message":{"text":"mark-body"}}}'),
      httpStatus: 500,
    },
    { name: 'data가 없는 오류 JSON', handler: respond(403, '{"error":{"code":403,"message":"mark-body"}}'), httpStatus: 403 },
    {
      name: '주소로 읽을 수 없는 리다이렉트',
      handler: respond(302, '', { location: 'http://[mark-header' }),
      causes: 'TypeError ← TypeError(ERR_INVALID_URL)',
    },
  ])('$name: 정해진 문구와 상태, 요청 id, 원인만 남긴다', async ({ handler, httpStatus, causes }) => {
    const { rpc, plain } = clientsFor(await listen(handler));

    expect(marksIn(printed(await thrownBy(plain.task.snapshot.query(INPUT))))).not.toEqual([]);

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(marksIn(printed(error))).toEqual([]);
    expect(error).toBeInstanceOf(TRPCClientError);
    expect(error).toHaveProperty('message', 'fetch failed');
    expect(error).toHaveProperty('data', undefined);
    expect(error).toHaveProperty('meta', { httpStatus, requestId: httpStatus && REQUEST_ID, causes });
  });

  it('BFF 주소를 읽을 수 없으면 주소와 조회 입력을 남기지 않는다', async () => {
    const { rpc, plain } = clientsFor('http://mark-host:port');

    expect(marksIn(printed(await thrownBy(plain.task.snapshot.query(INPUT))))).toEqual(['mark-host', 'mark-input']);

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(marksIn(printed(error))).toEqual([]);
    expect(error).toHaveProperty('message', 'fetch failed');
    expect(error).toHaveProperty('meta.causes', 'TypeError ← TypeError(ERR_INVALID_URL)');
  });

  it('BFF에 연결하지 못하면 연결 오류 코드를 남긴다', async () => {
    const { rpc } = clientsFor(await listen(respond(200, '')));
    await Promise.all(servers.splice(0).map(close));

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(error).toHaveProperty('message', 'fetch failed');
    expect(error).toHaveProperty('meta.causes', 'TypeError ← Error(ECONNREFUSED)');
  });

  it('원인이 자기 자신을 가리켜도 두 단계만 읽고 끝난다', () => {
    const cause = new Error('mark-cause');
    cause.cause = cause;
    expect(withoutResponse(new TRPCClientError('mark-message', { cause }))).toHaveProperty('meta.causes', 'Error ← Error');
  });
});

describe('라이브러리가 찍는 오류 (T240)', () => {
  it('컬렉션 조회가 실패해도 표준 오류에 BFF 응답이 남지 않는다', async () => {
    const { rpc } = clientsFor(await listen(respond(500, trpcFailure('INTERNAL_SERVER_ERROR', 500))));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const transport: TaskTransport = {
      snapshot: async () => ({ tasks: [], projects: [], cursor: 1 }),
      changes: (request, signal) => rpc.task.changes.query(request, { signal }),
      update: (input, signal) => rpc.task.update.mutate(input, { signal }),
      create: (input, signal) => rpc.task.create.mutate(input, { signal }),
      remove: (id, signal) => rpc.task.delete.mutate({ id }, { signal }),
      createProject: (input, signal) => rpc.task.createProject.mutate(input, { signal }),
      subscribe: () => () => {},
      summaries: (signal) => rpc.task.projects.query(undefined, { signal }),
      insights: (input, signal) => rpc.task.insights.query(input, { signal }),
    };
    const cache = createTaskServerCache('u1', transport, { realtime: false });

    try {
      await expect(cache.preloadSummaries()).rejects.toThrow();
    } finally {
      await cache.dispose();
    }

    const output = consoleError.mock.calls.flat().map(printed).join('\n');
    expect(output).toContain('QueryCollection');
    expect(output).toContain('BFF가 보낸 문구');
    expect(output).toContain('INTERNAL_SERVER_ERROR');
    expect(output).toContain('httpStatus: 500');
    expect(output).toContain(REQUEST_ID);
    expect(marksIn(output)).toEqual([]);
  });
});

describe('오류를 받아 갈라지는 동작은 그대로다 (T240)', () => {
  it('412는 커서 만료로 알아본다', async () => {
    const body = trpcFailure('PRECONDITION_FAILED', 412, APP_ERROR_CODES.SYNC_CURSOR_EXPIRED);
    const { rpc } = clientsFor(await listen(respond(412, body)));

    const error = await thrownBy(rpc.task.changes.query({ cursor: 1 }));
    expect(hasTrpcErrorCode(error, TRPC_ERROR_CODES.preconditionFailed)).toBe(true);
    expect(hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized)).toBe(false);
    expect(appErrorCodeOf(error)).toBe(APP_ERROR_CODES.SYNC_CURSOR_EXPIRED);
  });

  it.each([
    { name: '연결이 끊기면', first: ((request) => request.socket.destroy()) satisfies RequestListener },
    { name: '503이면', first: respond(503, trpcFailure('SERVICE_UNAVAILABLE', 503)) },
    { name: 'JSON이 아닌 502면', first: respond(502, '<html>') },
  ])('멱등 쓰기는 $name 다시 보내 성공 값을 받는다', async ({ first }) => {
    const handler = vi.fn<RequestListener>(respond(200, '{"result":{"data":{"syncSeq":7}}}')).mockImplementationOnce(first);
    const { rpc } = clientsFor(await listen(handler));

    const create = () => rpc.task.createProject.mutate({ name: '앱', color: 'blue' });
    await expect(retryIdempotent(create, { baseDelayMs: 1 })).resolves.toEqual({ syncSeq: 7 });
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('멱등 쓰기라도 4xx면 다시 보내지 않는다', async () => {
    const handler = vi.fn<RequestListener>(respond(422, trpcFailure('UNPROCESSABLE_CONTENT', 422)));
    const { rpc } = clientsFor(await listen(handler));

    const create = () => rpc.task.createProject.mutate({ name: '앱', color: 'blue' });
    await expect(retryIdempotent(create, { baseDelayMs: 1 })).rejects.toThrow('BFF가 보낸 문구');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('취소하면 BFF로 가던 요청도 끊는다', async () => {
    const abort = new AbortController();
    const disconnected = vi.fn();
    const { rpc } = clientsFor(
      await listen((_request, response) => {
        response.on('close', disconnected);
        abort.abort();
      }),
    );

    const error = await thrownBy(rpc.task.snapshot.query(INPUT, { signal: abort.signal }));
    expect(error).toHaveProperty('meta.causes', 'AbortError');
    await vi.waitFor(() => expect(disconnected).toHaveBeenCalledTimes(1));
  });

  it('값과 완료를 그대로 넘기고, 구독을 끊으면 다음 링크도 끊는다', () => {
    const op = { id: 1, type: 'query', path: 'task.projects', input: undefined, context: {}, signal: undefined } as const;
    const value = { result: { type: 'data', data: 1 } } as const;
    const teardown = vi.fn();
    const observer = { next: vi.fn(), error: vi.fn(), complete: vi.fn() };
    const link = responseFreeErrors({});

    link({
      op,
      next: () =>
        observable((inner) => {
          inner.next(value);
          inner.complete();
        }),
    }).subscribe(observer);
    expect(observer.next).toHaveBeenCalledExactlyOnceWith(value);
    expect(observer.complete).toHaveBeenCalledTimes(1);
    expect(observer.error).not.toHaveBeenCalled();

    link({ op, next: () => observable(() => teardown) })
      .subscribe(observer)
      .unsubscribe();
    expect(teardown).toHaveBeenCalledTimes(1);
  });
});
