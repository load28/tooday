import type { AppRouter } from '@tooday/bff';
import { acceptRequestId, REQUEST_ID_HEADER } from '@tooday/shared';
import { TRPCClientError, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';

type AppClientError = TRPCClientError<AppRouter>;
type ErrorTrace = { httpStatus: number | undefined; requestId: string | undefined; causes: string | undefined };

const UNREADABLE_RESPONSE_MESSAGE = 'fetch failed';

const nameWithCode = (error: Error): string =>
  'code' in error && typeof error.code === 'string' ? `${error.name}(${error.code})` : error.name;

function causesOf(cause: unknown): string | undefined {
  if (!(cause instanceof Error)) return undefined;
  return cause.cause instanceof Error ? `${nameWithCode(cause)} ← ${nameWithCode(cause.cause)}` : nameWithCode(cause);
}

function traceOf({ meta, cause }: AppClientError): ErrorTrace {
  const response = meta?.response instanceof Response ? meta.response : undefined;
  return {
    httpStatus: response?.status,
    requestId: acceptRequestId(response?.headers.get(REQUEST_ID_HEADER) ?? undefined),
    causes: causesOf(cause),
  };
}

export function withoutResponse(error: AppClientError): AppClientError {
  const { shape, data } = error;
  const meta = traceOf(error);
  if (!shape || !data) return new TRPCClientError(UNREADABLE_RESPONSE_MESSAGE, { meta });
  const { message, code } = shape;
  const { code: errorCode, httpStatus, path, appCode } = data;
  return new TRPCClientError(message, {
    result: { error: { message, code, data: { code: errorCode, httpStatus, path, appCode } } },
    meta,
  });
}

export const responseFreeErrors: TRPCLink<AppRouter> =
  () =>
  ({ op, next }) =>
    observable((observer) =>
      next(op).subscribe({
        next: (value) => observer.next(value),
        error: (error) => observer.error(withoutResponse(error)),
        complete: () => observer.complete(),
      }),
    );
