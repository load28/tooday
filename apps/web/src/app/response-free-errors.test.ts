import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import type { AppRouter } from '@tooday/bff';
import { APP_ERROR_CODES } from '@tooday/shared';
import { createTRPCClient, httpLink, TRPCClientError } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { retryIdempotent } from '@/app/idempotent-retry';
import { responseFreeErrors } from '@/app/response-free-errors';
import { createTrpc } from '@/app/trpc';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { appErrorCodeOf, hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/trpc-error';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

const RESPONSE_HEADERS = { 'content-type': 'application/json', 'set-cookie': 'sample=mark-cookie', 'x-sample': 'mark-header' };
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
    rpc: createTrpc().rpc,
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
  await Promise.all(servers.splice(0).map(close));
});

describe('웹이 던지는 tRPC 오류 (T240)', () => {
  it.each([
    { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500, appCode: undefined },
    { code: 'UNAUTHORIZED', httpStatus: 401, appCode: APP_ERROR_CODES.UNAUTHENTICATED },
    { code: 'PRECONDITION_FAILED', httpStatus: 412, appCode: APP_ERROR_CODES.SYNC_CURSOR_EXPIRED },
  ])('BFF의 $httpStatus 오류는 메시지와 정해진 코드만 남긴다', async ({ code, httpStatus, appCode }) => {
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
  });

  it.each([
    { name: 'JSON이 아닌 200의 짧은 본문', handler: respond(200, 'mark-body'), cause: 'SyntaxError' },
    { name: 'JSON이 아닌 502의 긴 본문', handler: respond(502, `mark-body ${'x'.repeat(200)}`), cause: 'SyntaxError' },
    { name: 'tRPC 꼴이 아닌 JSON', handler: respond(503, '{"message":"mark-body"}'), cause: 'Error' },
    { name: '메시지가 문자열이 아닌 오류 JSON', handler: respond(500, '{"error":{"code":1,"message":{"text":"mark-body"}}}') },
    { name: 'data가 없는 오류 JSON', handler: respond(403, '{"error":{"code":403,"message":"mark-body"}}') },
    {
      name: '주소로 읽을 수 없는 리다이렉트',
      handler: respond(302, '', { location: 'http://[mark-header' }),
      cause: 'TypeError ← TypeError(ERR_INVALID_URL)',
    },
  ])('$name이면 원인의 이름과 코드만 남긴다', async ({ handler, cause }) => {
    const { rpc, plain } = clientsFor(await listen(handler));

    expect(marksIn(printed(await thrownBy(plain.task.snapshot.query(INPUT))))).not.toEqual([]);

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(marksIn(printed(error))).toEqual([]);
    expect(error).toBeInstanceOf(TRPCClientError);
    expect(error).toHaveProperty('message', ['BFF 응답을 읽지 못했습니다', cause].filter(Boolean).join(' ← '));
    expect(error).toHaveProperty('data', undefined);
  });

  it('BFF 주소를 읽을 수 없으면 주소와 조회 입력을 남기지 않는다', async () => {
    const { rpc, plain } = clientsFor('http://mark-host:port');

    expect(marksIn(printed(await thrownBy(plain.task.snapshot.query(INPUT))))).toEqual(['mark-host', 'mark-input']);

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(marksIn(printed(error))).toEqual([]);
    expect(error).toHaveProperty('message', expect.stringContaining('ERR_INVALID_URL'));
  });

  it('BFF에 연결하지 못하면 연결 오류 코드를 남긴다', async () => {
    const { rpc } = clientsFor(await listen(respond(200, '')));
    await Promise.all(servers.splice(0).map(close));

    const error = await thrownBy(rpc.task.snapshot.query(INPUT));
    expect(error).toHaveProperty('message', expect.stringContaining('ECONNREFUSED'));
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
    expect(error).toHaveProperty('message', 'BFF 응답을 읽지 못했습니다 ← AbortError');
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
