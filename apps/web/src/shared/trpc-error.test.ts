import { APP_ERROR_CODES } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import { describe, expect, it } from 'vitest';
import { appErrorCodeOf, hasAppErrorCode, hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/trpc-error';

function trpcError(code: string, appCode?: string) {
  return TRPCClientError.from({ error: { code: -32029, message: 'x', data: { code, httpStatus: 429, appCode } } } as never);
}

describe('hasTrpcErrorCode', () => {
  it('BFF 429(TOO_MANY_REQUESTS)를 구분한다 — 로그인·가입 폼이 한도 문구를 띄우는 근거', () => {
    expect(hasTrpcErrorCode(trpcError('TOO_MANY_REQUESTS'), TRPC_ERROR_CODES.tooManyRequests)).toBe(true);
    expect(hasTrpcErrorCode(trpcError('UNAUTHORIZED'), TRPC_ERROR_CODES.tooManyRequests)).toBe(false);
    expect(hasTrpcErrorCode(new Error('x'), TRPC_ERROR_CODES.tooManyRequests)).toBe(false);
  });
});

describe('data.appCode (T052 v1.2)', () => {
  it('알려진 appCode만 받아들이고, 같은 422도 PASSWORD_TOO_COMMON과 PASSWORD_UNCHANGED를 구분한다', () => {
    const tooCommon = trpcError('UNPROCESSABLE_CONTENT', APP_ERROR_CODES.PASSWORD_TOO_COMMON);
    const unchanged = trpcError('UNPROCESSABLE_CONTENT', APP_ERROR_CODES.PASSWORD_UNCHANGED);
    expect(appErrorCodeOf(tooCommon)).toBe('PASSWORD_TOO_COMMON');
    expect(appErrorCodeOf(unchanged)).toBe('PASSWORD_UNCHANGED');
    expect(hasAppErrorCode(tooCommon, APP_ERROR_CODES.PASSWORD_TOO_COMMON)).toBe(true);
    expect(hasAppErrorCode(tooCommon, APP_ERROR_CODES.PASSWORD_UNCHANGED)).toBe(false);
    expect(hasAppErrorCode(unchanged, APP_ERROR_CODES.PASSWORD_UNCHANGED)).toBe(true);
    expect(appErrorCodeOf(trpcError('UNPROCESSABLE_CONTENT', 'NOT_A_REAL_CODE'))).toBeUndefined();
    expect(appErrorCodeOf(trpcError('UNPROCESSABLE_CONTENT'))).toBeUndefined();
    expect(appErrorCodeOf(new Error('x'))).toBeUndefined();
  });
});
