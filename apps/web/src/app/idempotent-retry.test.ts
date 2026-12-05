import { TRPCClientError } from '@trpc/client';
import { describe, expect, it, vi } from 'vitest';
import { isRetryableTransportError, retryIdempotent } from '@/app/idempotent-retry';

const httpError = (httpStatus: number) => new TRPCClientError('fail', { result: { error: { data: { httpStatus } } } } as never);
const networkError = () => new TRPCClientError('Failed to fetch');

describe('retryIdempotent (T066)', () => {
  it('네트워크 오류·5xx는 재시도 대상, 4xx·취소는 아니다', () => {
    expect(isRetryableTransportError(networkError())).toBe(true);
    expect(isRetryableTransportError(new DOMException('x', 'AbortError'))).toBe(false);
    expect(isRetryableTransportError(new Error('plain'))).toBe(false);
  });

  it('일시 오류 뒤 성공하면 결과를 돌려준다', async () => {
    const op = vi.fn().mockRejectedValueOnce(networkError()).mockResolvedValueOnce('ok');
    await expect(retryIdempotent(op, { baseDelayMs: 1 })).resolves.toBe('ok');
    expect(op).toHaveBeenCalledTimes(2);
  });

  it('재시도 대상이 아니면 바로 던진다', async () => {
    const op = vi.fn().mockRejectedValue(new Error('validation'));
    await expect(retryIdempotent(op, { baseDelayMs: 1 })).rejects.toThrow('validation');
    expect(op).toHaveBeenCalledTimes(1);
  });

  it('횟수를 다 쓰면 마지막 오류를 던진다', async () => {
    const op = vi.fn().mockRejectedValue(networkError());
    await expect(retryIdempotent(op, { attempts: 3, baseDelayMs: 1 })).rejects.toBeInstanceOf(TRPCClientError);
    expect(op).toHaveBeenCalledTimes(3);
  });

  it('응답 상태로 구분한다 — 5xx는 재시도, 4xx는 아니다', () => {
    expect(isRetryableTransportError(httpError(503))).toBe(true);
    expect(isRetryableTransportError(httpError(502))).toBe(true);
    expect(isRetryableTransportError(httpError(400))).toBe(false);
    expect(isRetryableTransportError(httpError(422))).toBe(false);
  });
});
