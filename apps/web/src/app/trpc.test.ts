import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ACCOUNT_PARAM } from '@tooday/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retryIdempotent } from '@/app/idempotent-retry';
import { BFF_REQUEST_TIMEOUT_MS, createTrpc, RefreshThrottledError, RefreshUnavailableError, refreshSession } from '@/app/trpc';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

function mockFetch(status: number) {
  const fetchMock = vi.fn(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// 테스트 환경은 node라 window가 없다. 탭이 공유하는 localStorage만 흉내 낸다.
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: memoryStorage() });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('refreshSession — 리프레시 결과 구분 (T051-A)', () => {
  it('200이면 true', async () => {
    mockFetch(200);
    await expect(refreshSession()).resolves.toBe(true);
  });

  it('401이면 false — 세션 상실', async () => {
    mockFetch(401);
    await expect(refreshSession()).resolves.toBe(false);
  });

  it('429(리프레시 한도)는 세션 상실이 아니다 — RefreshThrottledError로 구분한다', async () => {
    mockFetch(429);
    await expect(refreshSession()).rejects.toBeInstanceOf(RefreshThrottledError);
  });

  it('동시 호출은 한 번만 보낸다 (single-flight)', async () => {
    const fetchMock = mockFetch(200);
    await Promise.all([refreshSession(), refreshSession(), refreshSession()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('refreshSession — 탭 간 갱신 조율 (T063)', () => {
  it('잠금을 기다리는 사이 다른 탭이 갱신했으면 다시 보내지 않고 성공으로 본다', async () => {
    const fetchMock = mockFetch(200);
    // 다른 탭이 방금 갱신을 마쳤다(이 탭의 요청 뒤 시각)
    window.localStorage.setItem('tooday:refreshed-at', String(Date.now() + 1_000));
    await expect(refreshSession()).resolves.toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('성공하면 다른 탭이 볼 수 있게 갱신 시각을 남긴다', async () => {
    mockFetch(200);
    const before = Date.now();
    await refreshSession();
    expect(Number(window.localStorage.getItem('tooday:refreshed-at'))).toBeGreaterThanOrEqual(before);
  });

  it('서버가 거절해도 그 사이 다른 탭이 갱신했으면 성공으로 본다(서버 유예)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        window.localStorage.setItem('tooday:refreshed-at', String(Date.now() + 1_000));
        return new Response(null, { status: 401 });
      }),
    );
    await expect(refreshSession()).resolves.toBe(true);
  });
});

describe('refreshSession — 서버 장애는 세션 상실이 아니다 (T065)', () => {
  it('5xx면 RefreshUnavailableError', async () => {
    mockFetch(503);
    await expect(refreshSession()).rejects.toBeInstanceOf(RefreshUnavailableError);
  });

  it('네트워크 오류면 RefreshUnavailableError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await expect(refreshSession()).rejects.toBeInstanceOf(RefreshUnavailableError);
  });

  it('403은 세션 상실(false)', async () => {
    mockFetch(403);
    await expect(refreshSession()).resolves.toBe(false);
  });
});

describe('refreshSession — 갱신 키 (T267)', () => {
  const answers = (...results: Array<number | Error>) => {
    const keys: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        keys.push(JSON.parse(String(init.body)).refreshKey);
        const result = results.shift() ?? 200;
        if (result instanceof Error) throw result;
        return new Response(null, { status: result });
      }),
    );
    return keys;
  };
  const settle = () => refreshSession().catch(() => null);

  beforeEach(() => {
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => ++now);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['네트워크 오류', new TypeError('Failed to fetch')],
    ['30초 상한', new DOMException('timed out', 'TimeoutError')],
    ['5xx', 503],
    ['429', 429],
    ['400', 400],
    ['403', 403],
    ['413', 413],
  ])('성공이나 401을 받지 못하면(%s) 다음 갱신이 같은 키를 보내고, 성공한 뒤에는 새 키를 보낸다', async (_name, unanswered) => {
    const keys = answers(unanswered, 200, 200);
    await settle();
    await settle();
    await settle();
    expect(keys).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), keys[0], expect.stringMatching(/^[0-9a-f]{64}$/)]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('401이면 키를 버린다', async () => {
    const keys = answers(401, 200);
    await settle();
    await settle();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('보내기 전에 키를 저장해, 답을 기다리다 닫힌 창의 키를 다음 창이 쓴다', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)).refreshKey, window.localStorage.getItem('tooday:refresh-key'));
        throw new TypeError('closed');
      }),
    );
    await settle();
    vi.resetModules();
    const { pendingRefreshKey } = await import('@/app/refresh-key');
    const nextWindowKey = pendingRefreshKey();
    expect(sent).toEqual([nextWindowKey, nextWindowKey]);
  });

  it('저장소를 쓸 수 있으면, 다른 탭이 갱신을 마치고 버린 키를 다시 쓰지 않는다', async () => {
    const keys = answers(503, 200);
    await settle();
    window.localStorage.removeItem('tooday:refresh-key');
    await settle();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('저장된 값이 갱신 키의 형식이 아니면 새 키를 만든다', async () => {
    window.localStorage.setItem('tooday:refresh-key', 'broken');
    const keys = answers(200);
    await settle();
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['저장소 자체', {}],
    [
      '쓰기',
      {
        localStorage: {
          ...memoryStorage(),
          setItem: () => {
            throw new DOMException('full', 'QuotaExceededError');
          },
        },
      },
    ],
  ])('저장소를 쓰지 못해도(%s) 같은 창의 재시도는 같은 키를 보낸다', async (_name, windowWithoutStorage) => {
    vi.stubGlobal('window', windowWithoutStorage);
    const keys = answers(503, 200, 200);
    await settle();
    await settle();
    await settle();
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});

describe('BFF 요청의 응답 상한 (T260)', () => {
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

  const sessionLost = vi.fn();
  const readChanges = (signal = new AbortController().signal) => {
    const { rpcFor, onSessionLost } = createTrpc();
    onSessionLost(sessionLost);
    return rpcFor('u1')
      .task.changes.query({ cursor: 0 }, { signal })
      .catch((error: unknown) => error);
  };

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
    const rpc = createTrpc().rpcFor('u1');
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
