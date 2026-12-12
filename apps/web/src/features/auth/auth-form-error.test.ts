import { APP_ERROR_CODES } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import { describe, expect, it } from 'vitest';
import { authFormError } from '@/features/auth/auth-form-error';
import { getDictionary } from '@/shared/i18n';

const t = getDictionary('ko');

function trpcError(code: string, appCode?: string) {
  return TRPCClientError.from({ error: { message: 'x', code: -32_000, data: { code, appCode } } });
}

describe('authFormError', () => {
  it('appCode RATE_LIMITED나 tRPC TOO_MANY_REQUESTS면 한도 문구', () => {
    const expected = { form: t.auth.rateLimited, fields: {} };
    expect(authFormError(trpcError('INTERNAL_SERVER_ERROR', APP_ERROR_CODES.RATE_LIMITED), t)).toEqual(expected);
    expect(authFormError(trpcError('TOO_MANY_REQUESTS'), t)).toEqual(expected);
  });

  it('appCode SERVER_BUSY나 tRPC SERVICE_UNAVAILABLE이면 혼잡 문구', () => {
    const expected = { form: t.auth.serverBusy, fields: {} };
    expect(authFormError(trpcError('INTERNAL_SERVER_ERROR', APP_ERROR_CODES.SERVER_BUSY), t)).toEqual(expected);
    expect(authFormError(trpcError('SERVICE_UNAVAILABLE'), t)).toEqual(expected);
  });

  it('그 밖의 오류는 예상 밖 오류 문구', () => {
    const expected = { form: t.common.error.unexpected, fields: {} };
    expect(authFormError(trpcError('UNAUTHORIZED'), t)).toEqual(expected);
    expect(authFormError(new Error('offline'), t)).toEqual(expected);
  });
});
