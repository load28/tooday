# 네이티브 앱(WebView) 아키텍처 설계

> 상태: **설계 제안(미구현)**. iOS·Android 앱이 `apps/web`을 WebView로 띄우는 구조와 그 근거를 남긴다.
> 실기기에서 재지 않은 것은 [먼저 잴 것](#먼저-잴-것--0단계)에 모았다.

## 한눈에

```
apps/mobile (Expo, React Native)
  ├─ WebView ── https://app.example.com (apps/web) ── https://api.example.com (apps/bff)
  │                 세션 쿠키는 WebView의 쿠키 저장소에만 있다
  └─ 껍데기: 안전 영역, 뒤로 가기, 오류 화면, 딥링크, 쿠키 디스크 기록
         ▲ 메시지(packages/shared의 계약) ▼
```

| 결정 | 내용 |
| --- | --- |
| 1. 역할 | 화면과 업무는 모두 웹이 그린다. 앱은 웹이 못 하는 것만 한다 |
| 2. 세션 | 앱은 토큰을 갖지 않는다. 웹의 httpOnly 쿠키를 그대로 쓴다 |
| 3. 브리지 | 계약은 `packages/shared`에 하나만 두고, 비밀과 인증은 싣지 않는다 |
| 4. 수명 | 쿠키 기록, 프로세스 종료, 백그라운드 복귀를 앱이 챙긴다 |

BFF의 코드는 바꾸지 않는다.

## 결정 1 — 얇은 앱, Expo

`apps/mobile`을 새 워크스페이스로 둔다. React Native 공식 문서는 새 앱에
[프레임워크 사용을 권하고 Expo를 예로 든다](https://reactnative.dev/docs/environment-setup).

- 버전은 [Expo SDK 58](https://docs.expo.dev/versions/latest/)이 정한 짝을 따른다. React Native 0.88, React 19.3.0, iOS 16.4+, Android 7+다.
  WebView는 Expo가 권하는 [react-native-webview 14.0.1](https://docs.expo.dev/versions/latest/sdk/webview/)이다.
- `ios/`와 `android/`는 커밋하지 않고 설정에서 만든다([CNG](https://docs.expo.dev/workflow/continuous-native-generation/)).
- 화면이 하나뿐이라 내비게이션 라이브러리는 두지 않는다. 화면 이동은 TanStack Router가 계속 맡는다.

```
apps/mobile/
  app.config.ts          # 번들 id, 딥링크, 웹 주소(빌드 프로필마다)
  modules/cookie-flush/  # Android CookieManager.flush()를 부르는 로컬 모듈
  src/
    app.tsx              # 조립
    web-shell/           # WebView, 허용 출처, 오류 화면, 프로세스 종료 복구
    bridge/              # shared 계약을 읽고 보내는 곳
    back/  links/        # 뒤로 가기, 딥링크
```

`apps/mobile`은 `packages/shared`만 가져올 수 있다. `.dependency-cruiser.cjs`에 규칙을 더한다.

| 기각한 대안 | 까닭 |
| --- | --- |
| Expo 없이 React Native | 네이티브 폴더를 직접 관리해야 하고, 여기서 얻는 것이 없다 |
| 탭마다 WebView 하나 | 문서가 셋이면 업무 캐시와 SSE 연결도 셋이다. 지금의 탭바(T030)와도 겹친다 |
| 웹 빌드를 앱에 넣기 | 웹은 SSR과 요청별 CSP nonce를 쓴다(`apps/web/src/start.ts`). 출처가 바뀌어 쿠키와 `Origin` 검사도 깨진다 |

## 결정 2 — 앱은 토큰을 갖지 않는다

WebView가 여는 것은 웹의 실제 출처다. 그래서 로그인, 갱신, 로그아웃이 브라우저와 같은 코드와 쿠키로 돈다.

- iOS의 기본 저장소는 [데이터를 디스크에 남긴다](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/default()).
  react-native-webview는 `incognito`가 아니면 이 저장소를 쓴다(`RNCWebViewImpl.m:465`). Android WebView도 [기본으로 쿠키를 받는다](https://developer.android.com/reference/android/webkit/CookieManager).
- 쿠키는 httpOnly라 웹의 JS도 React Native의 JS도 토큰을 보지 않는다. [CLAUDE.md의 보안 규칙](../CLAUDE.md)과 맞는다.
- `X-Client: native`와 Bearer 길은 그대로 두되 이 앱은 쓰지 않는다. 앱이 BFF를 직접 불러야 하는 기능(위젯 등)이 생길 때의 자리다.

[인증 문서](authentication-architecture.md)는 "네이티브/웹뷰 브릿지는 쿠키를 못 쓴다"고 적는다.
앱의 React Native 코드가 BFF를 직접 부를 때의 이야기이고, WebView 안의 웹에는 해당하지 않는다. 구현할 때 그 문장도 고친다.

| 기각한 대안 | 까닭 |
| --- | --- |
| 앱이 토큰을 갖고 브리지로 웹에 넘기기 | 토큰이 웹의 JS에 닿아 T051이 막은 XSS 탈취가 다시 열린다 |
| 앱이 토큰을 갖고 WebView에 쿠키로 심기 | 회전하는 리프레시 토큰의 주인이 둘이 된다. 늦은 쪽이 옛 토큰을 내면 재사용으로 보고 세션이 끝난다 |
| 웹의 모든 요청을 앱이 대신 보내기 | 요청, 취소, SSE를 브리지 위에 다시 만들어야 한다 |

### 배포가 지킬 조건

- **웹과 API는 같은 등록 도메인 아래에 둔다**(`app.example.com`, `api.example.com`). 쿠키가 `SameSite=Lax`이고 BFF 응답이
  `Cross-Origin-Resource-Policy: same-site`라 지금도 필요한 조건이다.
- **두 호스트의 DNS는 같은 ALB를 같은 방식으로 가리킨다.** API만 CNAME으로 다른 도메인을 가리키면 WebKit이
  [응답 쿠키의 수명을 7일로 줄인다](https://webkit.org/tracking-prevention/). 둘의 CNAME이 같으면 줄이지 않는다. 이 ITP는 [WKWebView에 기본으로 켜져 있다](https://webkit.org/blog/10882/app-bound-domains/).

## 결정 3 — 브리지는 작고, 비밀이 없다

계약은 `packages/shared/src/native-bridge.ts`에 valibot 스키마로 둔다. 웹과 앱이 같은 타입을 쓰고, 받은 쪽은 반드시 검증한다.

| 방향 | 메시지 | 하는 일 |
| --- | --- | --- |
| 웹 → 앱 | `hello` | 웹이 떴다. 앱은 시작 화면을 걷는다 |
| 웹 → 앱 | `cookies-changed` | 로그인·갱신·로그아웃이 끝났다. 앱은 쿠키를 디스크에 적는다 |
| 웹 → 앱 | `back-result { id, handled }` | 뒤로 가기를 웹이 처리했는지 답한다 |
| 앱 → 웹 | `welcome { capabilities }` | 이 앱이 할 수 있는 일 |
| 앱 → 웹 | `back-pressed { id }` | Android 뒤로 가기가 눌렸다 |
| 앱 → 웹 | `open-path { path }` | 딥링크로 받은 경로를 연다 |

- **보내는 길.** 웹은 `window.ReactNativeWebView.postMessage`에 문자열을, 앱은 `injectJavaScript`로 `CustomEvent`를 보낸다.
- **버전.** 웹은 배포 즉시 바뀌지만 앱은 옛 버전이 오래 남는다. 메시지는 더하기만 하고, 웹은 `capabilities`에 있는 것만 쓴다. 모르는 메시지는 양쪽 모두 버린다.
- **시작할 때 값을 주입하지 않고 `hello`로 묻는다.** 문서 로드 전 주입은 [Android에서 늘 된다는 보장이 없다](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md).
- **웹의 자리.** 통신은 `app/native-bridge.ts`, 열린 시트의 목록은 `shared/back-stack.ts`, 둘의 연결은 `router.tsx`가 맡는다. 브라우저에서는 브리지가 없으므로 아무 일도 하지 않는다.

### 허용 출처

- **주소는 `new URL(url).origin`이 웹 출처와 똑같은지로 판단한다.** `originWhitelist`만 믿지 않는다. 이 값은 앞부분만 맞추는 정규식이 되어(`WebViewShared.tsx`의 `originWhitelistToRegex`),
  `https://app.example.com`을 적으면 `https://app.example.com.evil.com`도 통과한다.
- **다른 출처의 `https` 주소는 시스템 브라우저로 연다.** 그 밖의 스킴은 열지 않는다. `originWhitelist`는 `['*']`로 두어 이 판단을 `onShouldStartLoadWithRequest` 한 곳에서 한다.
  이 콜백은 [Android의 첫 로드에는 불리지 않으므로](https://github.com/react-native-webview/react-native-webview/blob/master/docs/Reference.md), `source`에 넣는 주소는 앱이 먼저 같은 검사를 한다.
- **메시지도 보낸 프레임의 출처를 확인한다.** 라이브러리는 Android에서 모든 출처의 메시지를 받는다(`RNCWebView.java`의 `Set.of("*")`). 보낸 쪽은 `nativeEvent.url`에 있다.
- **웹에 XSS가 생기면 공격자도 브리지를 부를 수 있다.** 그래서 토큰, 개인 정보, 임의 주소 열기는 메시지로 만들지 않는다.

## 결정 4 — 수명은 앱이 챙긴다

### 쿠키를 디스크에 적기 (Android)

**챙기지 않으면 앱이 꺼진 뒤 로그아웃될 수 있다.**

1. 리프레시 토큰은 갱신마다 바뀌고, 웹은 성공하면 갱신 키를 버린다(`refresh-session.ts`).
2. 새 쿠키가 디스크에 적히기 전에 앱이 죽으면 옛 쿠키만 남는다.
3. 20초 뒤에 온 옛 토큰은 재사용으로 보고 세션을 끝낸다([인증 문서](authentication-architecture.md)).

react-native-webview는 문서 로드가 끝날 때만 `flush()`를 부른다(`RNCWebViewClient.java`의 `onPageFinished`). 앱 안의 이동과 갱신은 문서를 새로 열지 않는다.
그래서 `cookies-changed`를 받을 때와 앱이 백그라운드로 갈 때 [`CookieManager.flush()`](https://developer.android.com/reference/android/webkit/CookieManager#flush())를 부른다.
iOS에는 같은 일을 하는 공개 API를 찾지 못했다. 0단계에서 잰다.

### 그 밖의 사건

| 사건 | 앱이 하는 일 |
| --- | --- |
| WebView 프로세스가 죽음 | iOS는 `onContentProcessDidTerminate`에서 다시 읽는다. Android는 `onRenderProcessGone`에서 [WebView를 새로 만들고](https://developer.android.com/develop/ui/views/layout/webapps/managing-webview) 마지막 주소를 연다. 1분에 두 번 죽으면 멈추고 오류 화면을 보인다 |
| 문서를 못 받음(연결 없음) | 네이티브 오류 화면과 "다시 시도". 문서가 `no-store`라 오프라인으로는 열 수 없다 |
| 웹이 5xx 문서를 줌 | 웹의 오류 화면을 그대로 보인다 |
| 백그라운드에서 돌아옴 | SSE가 조용히 끊겼으면 웹이 최대 62.5초 뒤에 안다(`LONGEST_SILENCE_MS`). 재서 늦으면 웹이 `visibilitychange`에서 다시 붙게 한다 |
| Android 뒤로 가기 | 웹에 묻는다. 시트가 열려 있으면 웹이 닫는다. 아니면 `goBack()`, 갈 곳이 없으면 앱을 나간다. 300ms 안에 답이 없으면 처리하지 않은 것으로 본다 |
| iOS 쓸어서 뒤로 | `allowsBackForwardNavigationGestures`를 켠다 |

### 안전 영역

앱이 네 변의 안전 영역을 모두 비우고 그 안에 WebView를 둔다.

- 웹은 아래쪽만 처리한다(`tab-bar.tsx`의 `safe-area-inset-bottom`). 위쪽 상태 표시줄과 바텀시트 아래쪽은 처리하지 않는다.
- Android WebView는 [버전 144부터 전체 화면이 아니어도 안전 영역 값을 준다](https://developer.android.com/develop/ui/views/layout/webapps/understand-window-insets). 그 전 버전에서는 웹이 믿을 값이 없다.
- 대가: 시트의 어두운 배경이 상태 표시줄까지 덮이지 않는다.

### 딥링크

`https://app.example.com/tasks/...`를 앱이 연다. 커스텀 스킴은 쓰지 않는다.

- 웹이 `/.well-known/apple-app-site-association`과 `/.well-known/assetlinks.json`을 내보낸다([iOS](https://docs.expo.dev/linking/ios-universal-links/), [Android](https://docs.expo.dev/linking/android-app-links/)).
- 앱이 꺼져 있었으면 그 주소로 WebView를 연다. 떠 있으면 `open-path`로 보내 문서를 다시 읽지 않는다. 로그인 여부는 지금처럼 웹의 `beforeLoad`가 정한다.

## 저장소에서 함께 바꿀 곳

| 곳 | 까닭 |
| --- | --- |
| `apps/web/Dockerfile`, `apps/bff/Dockerfile` | 워크스페이스의 `package.json`을 하나씩 복사한다. `apps/mobile/package.json`이 없으면 잠금 파일이 맞지 않을 수 있다 |
| `apps/web/Dockerfile`의 설치 | 모든 워크스페이스를 설치한다. BFF처럼 `--filter`를 걸어 React Native가 웹 이미지 빌드에 들어오지 않게 한다 |
| `apps/mobile/package.json`의 React | 웹은 `^19.3.1`, Expo 58은 19.3.0이다. 앱마다 다른 버전을 두고 모바일은 19.3.0으로 고정한다. 한 앱 안에서 겹치는 것만 [문제다](https://docs.expo.dev/guides/monorepos/) |
| 루트 `overrides` | `ws`, `undici` 등이 Expo 도구에도 걸린다. 0단계에서 빌드되는지 본다 |

Bun의 분리 설치(`linker = "isolated"`)는 [Expo가 지원한다](https://docs.expo.dev/guides/monorepos/). 스토어 빌드는 EAS Build로 하고 PR CI에는 타입체크, 린트, 단위 테스트만 둔다.

## 스토어 심사

- **Apple 4.2가 가장 큰 위험이다.** 앱은 [웹사이트를 다시 포장한 것 이상이어야 한다](https://developer.apple.com/app-store/review/guidelines/#minimum-functionality). 1~3단계만으로 통과한다고 볼 근거는 없다.
  푸시 알림(마감 알림)을 첫 출시에 넣기를 권한다. BFF에 기기 토큰 저장과 발송이 필요하므로 따로 설계한다.
- 계정 삭제는 웹 설정 화면에 이미 있다. 소셜 로그인은 없다.
- Google Play는 [주인의 허락 없이 웹사이트를 WebView로 보여 주는 앱](https://support.google.com/googleplay/android-developer/answer/9899034)을 금지한다. 우리 사이트라 해당하지 않는다.

## 단계

| 단계 | 내용 | 끝났다고 보는 기준 |
| --- | --- | --- |
| 0 | 버릴 시제품으로 아래를 잰다 | 표의 답이 모두 있다 |
| 1 | `apps/mobile` 껍데기: WebView, 허용 출처, 안전 영역, 오류·종료 복구, 쿠키 기록 | 로그인한 채 앱을 죽였다 켜도 로그인이 남는다 |
| 2 | 브리지와 뒤로 가기 | 시트, 상세, 탭에서 뒤로 가기가 차례로 된다 |
| 3 | 딥링크 | 앱이 꺼진 때와 떠 있는 때 모두 그 화면이 열린다 |
| 4 | 푸시 알림(따로 설계)과 스토어 제출 | 심사 통과 |

단계마다 태스크 하나로 한다. 쿠키 기록은 1단계에 넣는다. `cookies-changed`도 그때 먼저 만든다.

### 먼저 잴 것 — 0단계

| 물음 | 아니면 |
| --- | --- |
| iOS·Android 모두 `app.`에서 `api.`의 `__Host-` 쿠키가 저장되고 실리는가 (`thirdPartyCookiesEnabled={false}`로) | 결정 2를 다시 본다 |
| 로그인·갱신 직후 앱을 강제로 죽여도 새 쿠키가 남는가. iOS는 얼마나 걸리는가 | iOS도 남지 않으면 갱신 키를 버리는 때를 다시 설계한다 |
| `injectJavaScript`가 웹의 CSP 아래에서 도는가 | `postMessage`로 바꾼다 |
| 백그라운드 1분·10분·1시간 뒤 돌아와 변경이 보이기까지 얼마인가 | 웹이 `visibilitychange`에서 다시 붙는다 |
| 앱이 비운 안전 영역에 웹의 `env()` 여백이 겹치지 않는가. 키보드가 입력 칸을 가리지 않는가 | 한쪽만 비우게 나눈다 |
| 네이티브 `goBack()`이 TanStack Router의 이동 기록을 따르는가 | 웹이 `router.history`로 처리한다 |
