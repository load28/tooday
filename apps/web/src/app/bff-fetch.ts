import { ACCOUNT_PARAM, accountTag, TRPC_ENDPOINT } from '@tooday/shared';
import { requestBffUrl } from '@/app/runtime-config';
import {
  type AuthProcedure,
  announceCookiesChanged,
  COOKIE_EFFECT,
  markCookiesRenewed,
  replaceCookies,
} from '@/app/session-cookies';

/**
 * BFF 절대 URL 조립의 단일 소유자 — base URL 배선이 이 모듈 밖으로 새지 않게 한다.
 * T058: 주소는 실행 시 설정에서 읽는다(서버는 내부 주소, 브라우저는 공개 주소).
 */
export function bffUrl(path: string): string {
  return `${requestBffUrl()}${path}`;
}

export function accountUrl(path: string, userId: string, params: Record<string, string> = {}): string {
  return `${bffUrl(path)}?${new URLSearchParams({ [ACCOUNT_PARAM]: accountTag(userId), ...params })}`;
}

export const authProcedureUrl = (procedure: AuthProcedure): string => bffUrl(`${TRPC_ENDPOINT}/auth.${procedure}`);

const isAuthProcedure = (name: string): name is AuthProcedure => Object.hasOwn(COOKIE_EFFECT, name);

export function authProcedureOf(input: RequestInfo | URL): AuthProcedure | undefined {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const [path = ''] = url.split('?', 1);
  const [router, name = ''] = path.slice(path.lastIndexOf('/') + 1).split('.');
  return router === 'auth' && isAuthProcedure(name) ? name : undefined;
}

export const BFF_REQUEST_TIMEOUT_MS = 30_000;

export function fetchBff(input: RequestInfo | URL, init: RequestInit = {}, ...stops: AbortSignal[]): Promise<Response> {
  const deadline = AbortSignal.timeout(BFF_REQUEST_TIMEOUT_MS);
  const signal = AbortSignal.any([...(init.signal ? [init.signal] : []), deadline, ...stops]);
  return fetch(input, { ...init, credentials: 'include', signal });
}

export function sendBff(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const procedure = authProcedureOf(input);
  const effect = procedure ? COOKIE_EFFECT[procedure] : 'kept';
  if (effect === 'kept') return fetchBff(input, init);
  return replaceCookies(async (taken) => {
    const res = await fetchBff(input, init, taken);
    if (res.ok && effect === 'renewed') markCookiesRenewed();
    if (res.ok && effect === 'removed') announceCookiesChanged();
    return res;
  });
}
