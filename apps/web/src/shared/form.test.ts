import { TRPCClientError } from '@trpc/client';
import { describe, expect, it } from 'vitest';
import { hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/form';

function trpcError(code: string) {
  return TRPCClientError.from({ error: { code: -32029, message: 'x', data: { code, httpStatus: 429 } } } as never);
}

describe('hasTrpcErrorCode', () => {
  it('BFF 429(TOO_MANY_REQUESTS)를 구분한다 — 로그인·가입 폼이 한도 문구를 띄우는 근거', () => {
    expect(hasTrpcErrorCode(trpcError('TOO_MANY_REQUESTS'), TRPC_ERROR_CODES.tooManyRequests)).toBe(true);
    expect(hasTrpcErrorCode(trpcError('UNAUTHORIZED'), TRPC_ERROR_CODES.tooManyRequests)).toBe(false);
    expect(hasTrpcErrorCode(new Error('x'), TRPC_ERROR_CODES.tooManyRequests)).toBe(false);
  });
});
