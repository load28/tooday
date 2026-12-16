import { afterEach, describe, expect, it } from 'bun:test';
import type { TRPCDefaultErrorShape } from '@trpc/server';
import { TRPCError } from '@trpc/server';
import { getHTTPStatusCodeFromError } from '@trpc/server/http';
import { TRPC_ERROR_CODES_BY_KEY } from '@trpc/server/rpc';
import { DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';
import { formatTrpcError, INTERNAL_ERROR_PUBLIC_MESSAGE, isProductionEnv } from '#bff/trpc/error-formatter';

const originalNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  process.env.NODE_ENV = originalNodeEnv;
});

function format(opts: { trpcCode: TRPCError['code']; message: string; cause?: unknown }) {
  const error = new TRPCError({ code: opts.trpcCode, message: opts.message, cause: opts.cause });
  const shape: TRPCDefaultErrorShape = {
    message: opts.message,
    code: TRPC_ERROR_CODES_BY_KEY[error.code],
    data: {
      code: error.code,
      httpStatus: getHTTPStatusCodeFromError(error),
      path: 'auth.login',
      stack: 'Error: secret\n    at x',
    },
  };
  return formatTrpcError({ shape, error });
}

describe('formatTrpcError data.appCode (T052 v1.2)', () => {
  it('DomainError 코드를 data.appCode에 싣고, PASSWORD_TOO_COMMON과 PASSWORD_UNCHANGED를 구분한다', () => {
    process.env.NODE_ENV = 'development';
    const tooCommon = format({
      trpcCode: 'UNPROCESSABLE_CONTENT',
      message: 'x',
      cause: new DomainError(DOMAIN_ERROR_CODES.PASSWORD_TOO_COMMON),
    });
    const unchanged = format({
      trpcCode: 'UNPROCESSABLE_CONTENT',
      message: 'x',
      cause: new DomainError(DOMAIN_ERROR_CODES.PASSWORD_UNCHANGED),
    });
    expect(tooCommon.data).toMatchObject({ appCode: 'PASSWORD_TOO_COMMON', code: 'UNPROCESSABLE_CONTENT' });
    expect(unchanged.data).toMatchObject({ appCode: 'PASSWORD_UNCHANGED', code: 'UNPROCESSABLE_CONTENT' });
    expect(tooCommon.data.appCode).not.toBe(unchanged.data.appCode);
    expect(
      format({
        trpcCode: 'SERVICE_UNAVAILABLE',
        message: 'x',
        cause: new DomainError(DOMAIN_ERROR_CODES.SERVER_BUSY),
      }).data,
    ).toMatchObject({
      appCode: 'SERVER_BUSY',
    });
    expect(
      format({
        trpcCode: 'PRECONDITION_FAILED',
        message: 'x',
        cause: new DomainError(DOMAIN_ERROR_CODES.SYNC_CURSOR_EXPIRED),
      }).data,
    ).toMatchObject({ appCode: 'SYNC_CURSOR_EXPIRED' });
    expect(
      format({
        trpcCode: 'UNPROCESSABLE_CONTENT',
        message: 'x',
        cause: new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED),
      }).data,
    ).toMatchObject({
      appCode: 'QUOTA_EXCEEDED',
    });
  });

  it('프로덕션 DomainError는 appCode를 유지하고 스택은 빼며, 500에는 appCode를 싣지 않는다', () => {
    process.env.NODE_ENV = 'production';
    const login = format({
      trpcCode: 'UNAUTHORIZED',
      message: '이메일 또는 비밀번호가 올바르지 않습니다.',
      cause: new DomainError(DOMAIN_ERROR_CODES.INVALID_CREDENTIALS),
    });
    expect(login.data).toMatchObject({ appCode: 'INVALID_CREDENTIALS', code: 'UNAUTHORIZED' });
    expect(login.data).not.toHaveProperty('stack');
    expect(login.message).toBe('이메일 또는 비밀번호가 올바르지 않습니다.');

    const internal = format({
      trpcCode: 'INTERNAL_SERVER_ERROR',
      message: 'db connection refused at 10.0.0.5:5432',
    });
    expect(internal.message).toBe(INTERNAL_ERROR_PUBLIC_MESSAGE);
    expect(internal.data).not.toHaveProperty('stack');
    expect(internal.data).not.toHaveProperty('appCode');

    const leakedCause = format({
      trpcCode: 'INTERNAL_SERVER_ERROR',
      message: 'unexpected',
      cause: new DomainError(DOMAIN_ERROR_CODES.QUOTA_EXCEEDED),
    });
    expect(leakedCause.message).toBe(INTERNAL_ERROR_PUBLIC_MESSAGE);
    expect(leakedCause.data).not.toHaveProperty('appCode');
  });
});

describe('isProductionEnv — 규칙 밖 NODE_ENV는 프로덕션으로 본다 (T202)', () => {
  it.each([
    [{ NODE_ENV: 'production' }, true],
    [{ NODE_ENV: 'production\n' }, true],
    [{ NODE_ENV: 'Production' }, true],
    [{ NODE_ENV: 'staging' }, true],
    [{ NODE_ENV: 'development' }, false],
    [{ NODE_ENV: 'test' }, false],
    [{}, false],
  ] as const)('%o → %p', (env, expected) => {
    expect(isProductionEnv(env)).toBe(expected);
  });

  it('규칙 밖 값이면 500 메시지와 스택을 숨긴다', () => {
    process.env.NODE_ENV = 'production\n';
    const internal = format({ trpcCode: 'INTERNAL_SERVER_ERROR', message: 'db password=secret' });
    expect(internal.message).toBe(INTERNAL_ERROR_PUBLIC_MESSAGE);
    expect(internal.data).not.toHaveProperty('stack');
  });
});
