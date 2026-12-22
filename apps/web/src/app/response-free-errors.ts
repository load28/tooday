import type { AppRouter } from '@tooday/bff';
import { TRPCClientError, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';

type AppClientError = TRPCClientError<AppRouter>;

const causeChain = (cause: unknown): Error[] => (cause instanceof Error ? [cause, ...causeChain(cause.cause)] : []);

const nameWithCode = (error: Error): string =>
  'code' in error && typeof error.code === 'string' ? `${error.name}(${error.code})` : error.name;

function unreadableResponse(cause: unknown): AppClientError {
  return new TRPCClientError(['BFF 응답을 읽지 못했습니다', ...causeChain(cause).map(nameWithCode)].join(' ← '));
}

export function withoutResponse({ shape, data, cause }: AppClientError): AppClientError {
  if (!shape || !data) return unreadableResponse(cause);
  const { message, code } = shape;
  const { code: errorCode, httpStatus, path, appCode } = data;
  return new TRPCClientError(message, {
    result: { error: { message, code, data: { code: errorCode, httpStatus, path, appCode } } },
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
