import { TanStackDevtools } from '@tanstack/react-devtools';
import { createRootRouteWithContext, HeadContent, Outlet, Scripts } from '@tanstack/react-router';
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools';
import { createIsomorphicFn } from '@tanstack/react-start';
import { drawsNativeTabs } from '@tooday/shared';
import pretendardCss from 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css?url';
import { type ReactNode, useEffect } from 'react';
import { getCspNonce } from '@/app/csp-nonce';
import globalCss from '@/app/global.css?url';
import { RELOAD_ON_MISSING_ENTRY_SCRIPT } from '@/app/reload-on-missing-entry';
import { RESTORED_DOCUMENT_SCRIPT } from '@/app/restored-document';
import { publicBffUrl, publicConfigScript } from '@/app/runtime-config';
import { StylexStyleSheet } from '@/app/stylex-stylesheet';
import { AuthServerCacheProvider } from '@/entities/auth/context';
import type { RouterAppContext } from '@/router-context';
import { getDictionary, I18nProvider, type Locale, resolveLocale } from '@/shared/i18n';

// locale은 요청 스코프로 결정한다. 사전은 함수형 문구를 포함하므로 loader 데이터로 직렬화하지 않는다.
const resolveRequestLocale = createIsomorphicFn()
  .client((): Locale => resolveLocale(navigator.language))
  .server(async (): Promise<Locale> => {
    const { getRequestHeader } = await import('@tanstack/react-start/server');
    return resolveLocale(getRequestHeader('Accept-Language'));
  });

const resolveRequestNativeTabs = createIsomorphicFn()
  .client((): boolean => drawsNativeTabs(navigator.userAgent))
  .server(async (): Promise<boolean> => {
    const { getRequestHeader } = await import('@tanstack/react-start/server');
    return drawsNativeTabs(getRequestHeader('User-Agent') ?? '');
  });

export const Route = createRootRouteWithContext<RouterAppContext>()({
  loader: async () => {
    const [locale, nativeTabs] = await Promise.all([resolveRequestLocale(), resolveRequestNativeTabs()]);
    return { locale, nativeTabs };
  },
  component: RootComponent,
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content',
      },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
      { name: 'format-detection', content: 'telephone=no, email=no, address=no' },
      {
        title: 'TooDay',
      },
    ],
    links: [
      // Pretendard는 CDN 대신 pretendard 패키지를 번들해 자체 오리진에서 서빙한다.
      // 폰트는 별도 stylesheet link로 로드한다 (global.css는 레이어 선언·리셋 전용).
      {
        rel: 'stylesheet',
        href: pretendardCss,
      },
      {
        rel: 'stylesheet',
        href: globalCss,
      },
    ],
  }),
  shellComponent: RootDocument,
});

function RootComponent() {
  const { locale } = Route.useLoaderData();
  const { auth, nativeConnection } = Route.useRouteContext();
  const dictionary = getDictionary(locale);
  useEffect(() => {
    void nativeConnection.then((connection) => {
      if (connection.kind === 'app') connection.bridge.notify('initialized', {});
    });
  }, [nativeConnection]);
  return (
    <I18nProvider value={{ locale, dictionary }}>
      <AuthServerCacheProvider cache={auth}>
        <Outlet />
      </AuthServerCacheProvider>
    </I18nProvider>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <head>
        {/* 캐스케이드 레이어 순서 확정 — reset < base < stylex.
            stylex는 StyleX가 방출하는 stylex.priorityN의 부모 레이어다. 스타일시트 주입 순서와
            무관하게 컴포넌트 스타일이 리셋을 이기도록 이 한 줄이 자리를 확정한다.
            (컴포넌트끼리의 승패는 레이어가 아니라 stylex.props 인자 순서가 정한다) */}
        <style>{'@layer reset, base, stylex;'}</style>
        {/* T058: 실행 시 설정(공개 BFF 주소)과 되살아난 문서 다시 읽기(T330), 진입 스크립트를 받지 못하면 새로 열기(T368).
            앱 모듈보다 먼저 실행되도록 head에 둔다. 브라우저는 nonce 속성을 DOM에서 숨기므로 하이드레이션 경고를 끈다. */}
        <script
          nonce={getCspNonce()}
          suppressHydrationWarning
          // biome-ignore lint/security/noDangerouslySetInnerHtml: 우리 코드의 상수와, 서버가 만들어 `<`를 이스케이프한 JSON만 넣는다.
          dangerouslySetInnerHTML={{
            __html: RESTORED_DOCUMENT_SCRIPT + RELOAD_ON_MISSING_ENTRY_SCRIPT + publicConfigScript({ bffUrl: publicBffUrl() }),
          }}
        />
        <StylexStyleSheet />
        <HeadContent />
      </head>
      <body>
        {children}
        <TanStackDevtools
          config={{
            position: 'bottom-right',
          }}
          plugins={[
            {
              name: 'Tanstack Router',
              render: <TanStackRouterDevtoolsPanel />,
            },
          ]}
        />
        <Scripts />
      </body>
    </html>
  );
}
