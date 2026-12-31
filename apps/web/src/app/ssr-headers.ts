import { createIsomorphicFn } from '@tanstack/react-start';
import { publicBffUrl } from '@/app/runtime-config';

// T058: SSR이 BFF로 넘기는 요청 헤더. 쿠키 외에 상관관계 ID와 클라이언트 IP 경로를 넘긴다.
// X-Forwarded-For는 웹이 받은 값 그대로 넘긴다 — 맨 오른쪽은 로드밸런서가 붙인 실제 클라이언트 IP라,
// BFF(신뢰 홉 1)가 SSR 요청도 사용자 IP로 레이트 리밋한다. 넘기지 않으면 모든 익명 SSR이 웹 Pod IP 하나로 묶인다.
const FORWARDED_SSR_HEADERS = ['cookie', 'x-forwarded-for', 'x-request-id', 'x-amzn-trace-id'] as const;

// SSR에서만 브라우저가 보낸 세션 쿠키를 BFF로 전달한다.
// 서버 전용 모듈은 server 브랜치에서만 로드 — 클라이언트 번들에서는 컴파일 시 제거된다.
export const resolveSsrCookieHeaders = createIsomorphicFn()
  .client((): Record<string, string> => ({}))
  .server(async (): Promise<Record<string, string>> => {
    const { getRequestHeader } = await import('@tanstack/react-start/server');
    const headers: Record<string, string> = {};
    for (const name of FORWARDED_SSR_HEADERS) {
      const value = getRequestHeader(name);
      if (value) headers[name] = value;
    }
    return headers;
  });

const hostnameOf = (address: string): string | undefined => URL.parse(address)?.hostname;

export const receivesSessionCookies = createIsomorphicFn()
  .client(async (): Promise<boolean> => true)
  .server(async (): Promise<boolean> => {
    const { getRequestHeader } = await import('@tanstack/react-start/server');
    const host = getRequestHeader('host');
    return host === undefined || hostnameOf(`http://${host}`) === hostnameOf(publicBffUrl());
  });
