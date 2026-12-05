import { createIsomorphicFn } from '@tanstack/react-start';

/**
 * T058: BFF 주소는 빌드가 아니라 실행 시 정한다 — 같은 이미지를 환경만 바꿔 승격할 수 있게.
 *
 * - 공개 주소(`BFF_PUBLIC_URL`): 브라우저가 부른다. CSP connect-src에도 쓴다. SSR이 문서 head에
 *   `window.__TOODAY_CONFIG__`로 심고, 브라우저는 그것을 읽는다.
 * - 내부 주소(`BFF_INTERNAL_URL`): SSR이 클러스터 안 서비스로 바로 부른다(없으면 공개 주소).
 *   외부 로드밸런서를 왕복하지 않는다.
 * - `VITE_BFF_URL`(빌드 시)은 개발 호환용 대체 값이다.
 */
export interface PublicRuntimeConfig {
  bffUrl: string;
}

declare global {
  interface Window {
    __TOODAY_CONFIG__?: PublicRuntimeConfig;
  }
}

const DEV_BFF_URL = 'http://localhost:3002';

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

export const publicBffUrl = createIsomorphicFn()
  .server((): string => trimSlash(process.env.BFF_PUBLIC_URL || import.meta.env.VITE_BFF_URL || DEV_BFF_URL))
  .client((): string => trimSlash(window.__TOODAY_CONFIG__?.bffUrl || import.meta.env.VITE_BFF_URL || DEV_BFF_URL));

/** 이 실행 환경에서 BFF를 부를 주소 — 서버는 내부 주소, 브라우저는 공개 주소. */
export const requestBffUrl = createIsomorphicFn()
  .server((): string => trimSlash(process.env.BFF_INTERNAL_URL || publicBffUrl()))
  .client((): string => publicBffUrl());

/** 문서 head에 넣을 인라인 스크립트 본문. `<`를 이스케이프해 스크립트 종료 태그 삽입을 막는다. */
export function publicConfigScript(config: PublicRuntimeConfig): string {
  return `window.__TOODAY_CONFIG__=${JSON.stringify(config).replace(/</g, '\\u003c')};`;
}
