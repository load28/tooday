import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BFF_REQUEST_TIMEOUT_MS,
  createTrpc,
  RefreshThrottledError,
  RefreshUnavailableError,
  refreshSession,
} from '@/app/trpc';

vi.mock('@tanstack/react-start/server', () => ({ getRequestHeader: () => undefined }));

function mockFetch(status: number) {
  const fetchMock = vi.fn(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// 테스트 환경은 node라 window가 없다. 탭이 공유하는 localStorage만 흉내 낸다.
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: memoryStorage() });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

describe('BFF 요청의 응답 상한', () => {
  function unansweredFetch(...answered: number[]) {
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_input: unknown, init?: RequestInit) =>
          new Promise((resolve, reject) => {
            const status = answered.shift();
            if (status) resolve(new Response(null, { status }));
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      ),
    );
    return { timeout, expire: () => deadline.abort(new DOMException('timed out', 'TimeoutError')) };
  }

  it('BFF가 답하지 않으면 요청을 상한에서 끝낸다', async () => {
    const { timeout, expire } = unansweredFetch();
    const pending = createTrpc().rpc.task.changes.query({ cursor: 0 });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expire();
    await expect(pending).rejects.toMatchObject({ meta: { httpStatus: undefined, causes: 'TimeoutError' } });
    expect(timeout).toHaveBeenCalledWith(BFF_REQUEST_TIMEOUT_MS);
    expect(fetch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ credentials: 'include' }));
  });

  it('리프레시 뒤 다시 보낸 요청도 상한에서 끝낸다', async () => {
    const { expire } = unansweredFetch(401, 200);
    const pending = createTrpc().rpc.task.changes.query({ cursor: 0 });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expire();
    await expect(pending).rejects.toMatchObject({ meta: { causes: 'TimeoutError' } });
  });

  it('부른 쪽이 취소하면 상한을 기다리지 않고 끝난다', async () => {
    unansweredFetch();
    const caller = new AbortController();
    const pending = createTrpc().rpc.task.changes.query({ cursor: 0 }, { signal: caller.signal });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    caller.abort();
    await expect(pending).rejects.toThrow();
  });

  it('리프레시가 상한을 넘기면 세션 상실이 아니라 판단할 수 없음이고, 다음 갱신은 다시 보낸다', async () => {
    const { expire } = unansweredFetch();
    const pending = refreshSession();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expire();
    await expect(pending).rejects.toBeInstanceOf(RefreshUnavailableError);
    vi.restoreAllMocks();
    mockFetch(200);
    await expect(refreshSession()).resolves.toBe(true);
  });
});
