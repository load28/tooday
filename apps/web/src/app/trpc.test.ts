import { afterEach, describe, expect, it, vi } from 'vitest';
import { RefreshThrottledError, refreshSession } from '@/app/trpc';

function mockFetch(status: number) {
  const fetchMock = vi.fn(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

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
