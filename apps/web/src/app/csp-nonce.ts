import { createIsomorphicFn, getGlobalStartContext } from '@tanstack/react-start';

/**
 * 이번 요청의 CSP nonce (T052 B).
 * - 서버: start.ts 요청 미들웨어가 만든 nonce를 전역 Start 컨텍스트에서 읽는다. 라우터가 이 값을
 *   `ssr.nonce`로 받아 하이드레이션 스크립트·모듈 스크립트·`<meta property="csp-nonce">`에 싣는다.
 * - 클라이언트: 브라우저는 `nonce` 속성을 DOM에서 숨기므로, 라우터가 심은 meta에서 읽어 서버와 같은 값으로
 *   하이드레이션한다(클라이언트가 나중에 넣는 스크립트도 같은 nonce를 단다).
 */
export const getCspNonce = createIsomorphicFn()
  .server((): string | undefined => {
    try {
      const nonce = getGlobalStartContext()?.cspNonce;
      return typeof nonce === 'string' ? nonce : undefined;
    } catch {
      // 요청 컨텍스트 밖(빌드·프리렌더 도구 등)에서는 nonce가 없다
      return undefined;
    }
  })
  .client((): string | undefined => {
    const meta = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]');
    return meta?.content || undefined;
  });
