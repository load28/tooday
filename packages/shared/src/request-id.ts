export const REQUEST_ID_HEADER = 'X-Request-Id';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

export function acceptRequestId(incoming: string | undefined): string | undefined {
  return incoming !== undefined && REQUEST_ID_PATTERN.test(incoming) ? incoming : undefined;
}
