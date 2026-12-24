import { expect, it } from 'vitest';
import { authProcedureOf } from '@/app/bff-fetch';
import { COOKIE_EFFECT } from '@/app/session-cookies';

const BFF = 'http://bff.internal/trpc';

it.each(Object.keys(COOKIE_EFFECT))('auth.%s 요청은 주소가 문자열, URL, Request 어느 것으로 와도 알아본다', (name) => {
  const url = `${BFF}/auth.${name}?account=a.b/task.update`;
  expect([url, new URL(url), new Request(url)].map(authProcedureOf)).toEqual([name, name, name]);
});

it.each(['task.login', 'oauth.refresh', 'auth.unknown', 'auth.toString', 'auth', 'login'])(
  '%s은(는) 인증 요청이 아니다',
  (path) => {
    expect(authProcedureOf(`${BFF}/${path}`)).toBeUndefined();
  },
);
