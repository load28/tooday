import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ACCOUNT_PARAM } from '@tooday/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BFF_REQUEST_TIMEOUT_MS } from '@/app/bff-fetch';
import { retryIdempotent } from '@/app/idempotent-retry';
import { memoryStorage } from '@/app/memory-storage.fixture';
import { RefreshUnavailableError, refreshSession } from '@/app/refresh-session';
import type { TrpcContext } from '@/app/trpc';
import { createTestTrpc } from '@/app/trpc.fixture';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: memoryStorage() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('BFF 요청: 응답 상한(T260)과 401 뒤의 갱신(T353)', () => {
  const servers: Server[] = [];

  async function startBff(...answers: RequestListener[]) {
    const handler = vi.fn<RequestListener>();
    for (const answer of answers) handler.mockImplementationOnce(answer);
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    vi.stubEnv('BFF_INTERNAL_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const received = (count: number) => vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(count));
    return { received };
  }

  function controlDeadlines() {
    const deadlines: AbortController[] = [];
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const deadline = new AbortController();
      deadlines.push(deadline);
      return deadline.signal;
    });
    const expire = (request: number) => deadlines[request - 1]?.abort(new DOMException('timed out', 'TimeoutError'));
    return { timeout, expire };
  }

  const noAnswer: RequestListener = () => {};
  const respond =
    (status: number, body: string): RequestListener =>
    (_request, response) => {
      response.writeHead(status, { 'content-type': 'application/json', 'x-request-id': `req-status-${status}` });
      response.end(body);
    };
  const unauthorized = respond(
    401,
    JSON.stringify({
      error: { message: '로그인이 필요합니다.', code: -32_001, data: { code: 'UNAUTHORIZED', httpStatus: 401 } },
    }),
  );
  const refreshed = respond(200, '{"result":{"data":{"ok":true}}}');
  const ANSWER = { answer: '다시 보낸 요청의 답' };
  const answered = respond(200, JSON.stringify({ result: { data: ANSWER } }));

  const sessionLost = vi.fn();
  const ask = (request: (trpc: TrpcContext) => Promise<unknown>) => {
    const trpc = createTestTrpc({ onSessionLost: sessionLost });
    return request(trpc).catch((error: unknown) => error);
  };
  const readChanges = (signal = new AbortController().signal) =>
    ask(({ rpcFor }) => rpcFor('u1').task.changes.query({ cursor: 0 }, { signal }));
  const checkUser = () => ask(({ sessionRpc }) => sessionRpc.getCurrentUser.query());

  afterEach(async () => {
    sessionLost.mockReset();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each(['브라우저', 'SSR'])('%s: BFF가 답하지 않으면 상한에서 끝낸다', async (side) => {
    if (side === 'SSR') vi.unstubAllGlobals();
    const { timeout, expire } = controlDeadlines();
    const { received } = await startBff(noAnswer);
    const failure = readChanges();
    await received(1);
    expire(1);
    expect(await failure).toMatchObject({ meta: { httpStatus: undefined, causes: 'TimeoutError' } });
    expect(timeout).toHaveBeenCalledWith(BFF_REQUEST_TIMEOUT_MS);
  });

  it('BFF가 본문을 끝내지 않아도 상한에서 끝낸다', async () => {
    const { expire } = controlDeadlines();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await startBff((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.write('{');
    });
    const failure = readChanges();
    await vi.waitFor(async () => expect(await fetchSpy.mock.results[0]?.value).toHaveProperty('bodyUsed', true));
    expire(1);
    expect(await failure).toMatchObject({ meta: { causes: 'TimeoutError' } });
  });

  it('갱신과 다시 보내는 요청은 저마다 새 상한을 갖고 모두 쿠키를 실으며, 다시 보내는 요청도 계정을 밝힌다', async () => {
    const { timeout, expire } = controlDeadlines();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { received } = await startBff(unauthorized, refreshed, noAnswer);
    const failure = readChanges();
    await received(3);
    expire(3);
    expect(await failure).toMatchObject({ meta: { httpStatus: undefined, causes: 'TimeoutError' } });
    expect(timeout.mock.calls).toEqual([[BFF_REQUEST_TIMEOUT_MS], [BFF_REQUEST_TIMEOUT_MS], [BFF_REQUEST_TIMEOUT_MS]]);
    expect(fetchSpy.mock.calls.map(([, init]) => init?.credentials)).toEqual(['include', 'include', 'include']);
    const accounts = fetchSpy.mock.calls.map(([input]) => new URL(String(input)).searchParams.get(ACCOUNT_PARAM));
    expect(accounts).toEqual(['u1', null, 'u1']);
  });

  it('갱신이 상한을 넘기면 세션 상실이 아니라 RefreshUnavailableError이고, 다음 갱신은 다시 보낸다', async () => {
    const { expire } = controlDeadlines();
    const { received } = await startBff(noAnswer, refreshed);
    const failure = refreshSession().catch((error: unknown) => error);
    await received(1);
    expire(1);
    expect(await failure).toBeInstanceOf(RefreshUnavailableError);
    await expect(refreshSession()).resolves.toBe(true);
    await received(2);
  });

  it('상한에서 끝난 멱등 쓰기는 다시 보내 성공 값을 받는다', async () => {
    const { expire } = controlDeadlines();
    const { received } = await startBff(noAnswer, respond(200, '{"result":{"data":{"syncSeq":7}}}'));
    const rpc = createTestTrpc().rpcFor('u1');
    const created = retryIdempotent(() => rpc.task.createProject.mutate({ name: '앱', color: 'blue' }), { baseDelayMs: 1 });
    await received(1);
    expire(1);
    await expect(created).resolves.toEqual({ syncSeq: 7 });
  });

  it('갱신이 거절되면 세션 상실을 알리고 처음 받은 401을 돌려준다', async () => {
    await startBff(unauthorized, unauthorized);
    expect(await readChanges()).toMatchObject({
      data: { code: 'UNAUTHORIZED' },
      meta: { httpStatus: 401, requestId: 'req-status-401', causes: undefined },
    });
    expect(sessionLost).toHaveBeenCalledTimes(1);
  });

  describe.each([
    ['업무 읽기', () => readChanges()],
    ['사용자 확인', checkUser],
  ])('%s', (_name, request) => {
    it('갱신에 성공하면 다시 보낸 요청의 답을 돌려주고, 세션 상실을 알리지 않는다', async () => {
      await startBff(unauthorized, refreshed, answered);
      expect(await request()).toEqual(ANSWER);
      expect(sessionLost).not.toHaveBeenCalled();
    });

    it('다시 보낸 요청도 401이면 갱신을 되풀이하지 않고 그 401을 돌려주며, 세션 상실을 알리지 않는다', async () => {
      const { received } = await startBff(unauthorized, refreshed, unauthorized, refreshed, answered);
      expect(await request()).toMatchObject({ data: { code: 'UNAUTHORIZED' }, meta: { httpStatus: 401 } });
      await received(3);
      expect(sessionLost).not.toHaveBeenCalled();
    });

    it('403은 토큰의 만료가 아니므로 갱신하지 않고 그대로 돌려준다', async () => {
      const forbidden = { error: { message: '거절', code: -32_003, data: { code: 'FORBIDDEN', httpStatus: 403 } } };
      const { received } = await startBff(respond(403, JSON.stringify(forbidden)), refreshed, answered);
      expect(await request()).toMatchObject({ data: { code: 'FORBIDDEN' }, meta: { httpStatus: 403 } });
      await received(1);
    });

    it('SSR은 새 쿠키를 브라우저에 돌려줄 수 없으므로 갱신하지 않고 401을 돌려준다', async () => {
      vi.unstubAllGlobals();
      const { received } = await startBff(unauthorized, refreshed, answered);
      expect(await request()).toMatchObject({ data: { code: 'UNAUTHORIZED' }, meta: { httpStatus: 401 } });
      await received(1);
      expect(sessionLost).not.toHaveBeenCalled();
    });
  });

  it.each<[string, (trpc: TrpcContext) => Promise<unknown>]>([
    ['프로젝트 만들기', ({ rpcFor }) => rpcFor('u1').task.createProject.mutate({ name: '앱', color: 'blue' })],
    ['계정 삭제', ({ rpcFor }) => rpcFor('u1').auth.deleteAccount.mutate({ password: 'password-1' })],
  ])('쓰기도 갱신한 뒤 처음과 같은 주소, 방법, 형식, 본문으로 다시 보낸다: %s', async (_name, write) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await startBff(unauthorized, refreshed, answered);
    expect(await ask(write)).toEqual(ANSWER);
    const [first, , again] = await Promise.all(
      fetchSpy.mock.calls.map(async (call) => {
        const sent = new Request(...call);
        return { url: sent.url, method: sent.method, contentType: sent.headers.get('Content-Type'), body: await sent.text() };
      }),
    );
    expect(again).toEqual(first);
  });

  it('갱신을 기다리는 사이 부른 쪽이 취소했으면, 갱신이 거절돼도 세션 상실을 알리지 않는다', async () => {
    const caller = new AbortController();
    await startBff(unauthorized, (request, response) => {
      caller.abort();
      unauthorized(request, response);
    });
    expect(await readChanges(caller.signal)).toMatchObject({ meta: { causes: 'AbortError' } });
    expect(sessionLost).not.toHaveBeenCalled();
  });

  it.each([
    { refresh: 429, causes: 'RefreshThrottledError' },
    { refresh: 503, causes: 'RefreshUnavailableError' },
  ])(
    '갱신으로 세션을 알 수 없으면 세션을 끝내지도, 로그인하지 않은 것(401)으로 알리지도 않는다: $refresh (T293)',
    async ({ refresh, causes }) => {
      await startBff(unauthorized, respond(refresh, '{}'));
      expect(await readChanges()).toMatchObject({ data: undefined, meta: { httpStatus: undefined, causes } });
      expect(sessionLost).not.toHaveBeenCalled();
    },
  );

  it('다시 보내는 요청도 부른 쪽이 취소하면 상한을 기다리지 않는다', async () => {
    const { received } = await startBff(unauthorized, refreshed, noAnswer);
    const caller = new AbortController();
    const failure = readChanges(caller.signal);
    await received(3);
    caller.abort();
    expect(await failure).toMatchObject({ meta: { causes: 'AbortError' } });
  });

  it('갱신을 기다리는 사이 첫 요청의 상한이 지나도 세션을 끝내지 않는다', async () => {
    const { expire } = controlDeadlines();
    const { received } = await startBff(unauthorized, noAnswer);
    const failure = readChanges();
    await received(2);
    expire(1);
    expire(2);
    expect(await failure).toMatchObject({ data: undefined, meta: { causes: 'RefreshUnavailableError ← TimeoutError' } });
    expect(sessionLost).not.toHaveBeenCalled();
  });
});
