# 네이티브 앱(WebView) 아키텍처 설계

> 상태: **iOS와 Android 껍데기만 구현**([iOS 여는 법](#ios-앱-열기), [Android 여는 법](#android-앱-열기)). 나머지는 설계 제안이다. Swift로 만든 iOS 앱과 Kotlin으로 만든 Android 앱이 `apps/web`을 WebView로 띄우는 구조와 그 근거를 남긴다.
> 실기기에서 재지 않은 것은 [먼저 잴 것](#먼저-잴-것--0단계)에 모았다.

## 한눈에

```
native/ios      Swift  · WKWebView ─┐
                                    ├─ https://app.example.com (apps/web) ── https://api.example.com (apps/bff)
native/android  Kotlin · WebView   ─┘     웹 세션은 WebView의 쿠키에, 앱 세션은 보안 저장소에 있다
        ▲
        └── 메시지: 계약은 packages/shared 한 곳, 두 앱은 같은 예시 JSON으로 검사한다
```

| 결정 | 내용 |
| --- | --- |
| 1. 역할 | 화면과 업무는 웹이 그린다. 앱은 탭바, 로그인과 비밀번호 화면, 웹이 못 하는 것만 한다 |
| 2. 세션 | 앱에서 로그인하고, 한 번만 쓰는 표로 WebView에 웹 세션의 쿠키를 만든다 |
| 3. 브리지 | 플랫폼의 공식 메시지 API만 쓰고, 비밀과 인증은 싣지 않는다 |
| 4. 수명 | 쿠키 기록, 프로세스 종료, 뒤로 가기, 딥링크를 앱이 챙긴다 |
| 5. 탭바 | 브라우저에서는 웹이, 앱에서는 네이티브가 그린다. 웹의 주소와 배포는 하나다 |

BFF에는 이어진 세션, 한 번만 쓰는 표, 설정으로 바꾸는 최소 앱 버전(`pub.appConfig`)이 더해진다. 브라우저가 쓰는 길은 바뀌지 않는다.

## 결정 1 — 얇은 네이티브 앱 둘

| | iOS | Android |
| --- | --- | --- |
| 언어와 화면 | Swift, SwiftUI가 `WKWebView`를 감싼다(`UIViewRepresentable`) | Kotlin, Activity 하나와 `WebView` 하나 |
| 최소 버전 | iOS 16.4. 이때부터 [Safari로 WebView를 들여다볼 수 있다](https://developer.apple.com/documentation/webkit/wkwebview/isinspectable) | Android 8.0(API 26). 이때부터 [렌더러가 죽은 것을 알 수 있다](https://developer.android.com/reference/android/webkit/WebViewClient) |
| 대상 버전 | 제출할 때의 Xcode 기본값 | API 36. [Google Play가 요구한다](https://developer.android.com/google/play/requirements/target-sdk) |
| 지원 기기 | iPhone 전용. iPad에서는 [호환 모드로 돈다](https://developer.apple.com/app-store/review/guidelines/#hardware-compatibility)(App Review 2.4.1). 기기는 뒤에 더할 수 있어도 [뺄 수 없어](https://developer.apple.com/library/archive/qa/qa1623/_index.html) iPhone으로 시작한다 | - |
| 더하는 라이브러리 | 없음 | `androidx.webkit`, `androidx.activity`, `androidx.core`(인셋), Material Components(탭바) |

```
native/
  ios/TooDay/       App · Account · WebShell · Bridge · Links     + TooDayTests
  android/app/      MainActivity · account · webshell · bridge · links   + test
```

- **`apps/` 밖에 둔다.** `apps/*`는 Bun 워크스페이스이고, `scripts/lint-deps.mjs`는 그 아래 모든 폴더에 `tsconfig.json`이 있다고 본다.
- **화면 이동은 TanStack Router가 계속 맡는다.** 앱에는 탭바, WebView 하나, 로그인과 비밀번호 화면, 오류 화면만 있다.
- **Android는 화면 회전 등으로 Activity를 다시 만들지 않게 한다**(`android:configChanges`). 다시 만들면 [WebView도 없어진다](https://developer.android.com/develop/ui/views/layout/webapps/webview). `saveState`가 쓰던 글까지 되살린다는 근거는 찾지 못했다.

| 기각한 대안 | 까닭 |
| --- | --- |
| SwiftUI의 `WebPage` | [iOS 26부터](https://developer.apple.com/documentation/webkit/webpage)만 쓸 수 있다 |
| 업무 화면까지 네이티브로 | 같은 화면을 세 번 만든다. 계정 화면 넷만 이 값을 치른다 |
| 탭마다 WebView 하나 | 문서가 셋이면 업무 캐시와 SSE 연결도 셋이다 |
| 웹 빌드를 앱에 넣기 | 웹은 SSR과 요청별 CSP nonce를 쓴다(`apps/web/src/start.ts`). 출처가 바뀌어 쿠키와 `Origin` 검사도 깨진다 |

## 결정 2 — 앱에서 로그인하고 웹 세션을 만들어 준다

앱이 네이티브 화면에서 로그인해 자기 세션을 갖는다. 그 세션으로 한 번만 쓰는 표를 받아 WebView에 웹 세션의 쿠키를 만든다.
웹은 그 쿠키로 브라우저와 똑같이 돈다. 흐름과 BFF에서 바꿀 것은 [상세 설계의 인증](native-bridge-design.md#5-인증)에 있다.

- **세션은 둘이고 이어져 있다.** 리프레시 토큰은 나눠 쓰지 않고, 로그아웃하면 둘 다 끝난다.
- **토큰과 표는 웹의 JS에 닿지 않는다.** 앱의 토큰은 보안 저장소에, 웹의 토큰은 httpOnly 쿠키에 있다.
- iOS는 기본 저장소(`WKWebsiteDataStore.default()`)를 쓴다. 이 저장소는 [데이터를 디스크에 남긴다](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/default()).
- Android WebView는 [기본으로 쿠키를 받는다](https://developer.android.com/reference/android/webkit/CookieManager). 다른 사이트의 쿠키는 기본으로 막는데, 웹과 API는 같은 사이트라 켜지 않는다.

| 기각한 대안 | 까닭 |
| --- | --- |
| 웹에서 로그인하고 쿠키만 쓰기 | 앱이 BFF를 부를 수 없어 위젯과 푸시 등록이 웹에 매인다. 비밀번호를 WebView에 넣는다 |
| 앱의 토큰을 브리지로 웹에 넘기기 | 토큰이 웹의 JS에 닿아 T051이 막은 XSS 탈취가 다시 열린다 |
| 앱의 토큰을 그대로 WebView의 쿠키로 심기 | 회전하는 리프레시 토큰의 주인이 둘이 된다. 늦은 쪽이 옛 토큰을 내면 재사용으로 보고 세션이 끝난다 |
| 웹의 요청을 앱이 대신 보내기 | 요청, 취소, SSE를 브리지 위에 다시 만들어야 한다 |

### 배포가 지킬 조건

- **웹과 API는 같은 등록 도메인 아래에 둔다**(`app.example.com`, `api.example.com`). 쿠키가 `SameSite=Lax`이고 BFF 응답이
  `Cross-Origin-Resource-Policy: same-site`라 지금도 필요한 조건이다.
- **두 호스트의 DNS는 같은 ALB를 같은 방식으로 가리킨다.** API만 CNAME으로 다른 도메인을 가리키면 WebKit이
  [응답 쿠키의 수명을 7일로 줄인다](https://webkit.org/tracking-prevention/). 둘의 CNAME이 같으면 줄이지 않는다. 이 ITP는 [WKWebView에 기본으로 켜져 있다](https://webkit.org/blog/10882/app-bound-domains/).

## 결정 3 — 브리지는 작고, 비밀이 없다

요청(네이티브 기능)과 이벤트로 나누고 JSON-RPC 2.0의 모양을 쓴다. 메시지의 목록, 연결하는 순서, 오류, 데이터와 인증의 규칙은
[native-bridge-design.md](native-bridge-design.md)에 있다. 이 문서는 아래 이름만 쓴다.

| 방향 | 이름 | 하는 일 |
| --- | --- | --- |
| 웹 → 앱 | `initialize` | 웹이 떴다. 앱은 할 수 있는 일과 탭바의 높이로 답한다 |
| 웹 → 앱 | `session.renew` | 웹 세션이 끝났다. 앱이 다시 만들거나 로그인 화면을 보인다 |
| 웹 → 앱 | `cookies.changed` | 갱신·로그아웃이 끝났다. Android는 쿠키를 디스크에 적는다 |
| 웹 → 앱 | `chrome.changed` | 지금의 탭(없으면 `null`), 바텀시트가 열렸는지, 웹에 돌아갈 화면이 있는지(`canGoBack`). 앱은 처음 받으면 시작 화면을 걷는다 |
| 앱 → 웹 | `tab.selected` | 네이티브 탭이 눌렸다 |
| 앱 → 웹 | `back.pressed` | Android만. 열린 시트를 닫는다. 없으면 앞 화면으로 간다 |
| 앱 → 웹 | `path.opened` | 딥링크로 받은 경로를 연다 |
| 앱 → 웹 | `layout.changed` | 탭바의 높이가 바뀌었다 |

### 보내고 받는 길

| | iOS | Android |
| --- | --- | --- |
| 웹 → 앱 | [`window.webkit.messageHandlers.tooday.postMessage`](https://developer.apple.com/documentation/webkit/wkscriptmessagehandler) | [`window.tooday.postMessage`](https://developer.android.com/reference/androidx/webkit/WebViewCompat)(`addWebMessageListener`) |
| 앱 → 웹 | [`callAsyncJavaScript`](https://developer.apple.com/documentation/webkit/wkwebview/callasyncjavascript(_:arguments:in:contentworld:)). 값은 `arguments`로 넘겨 문자열로 코드를 만들지 않는다 | `initialize` 때 받은 `JavaScriptReplyProxy`의 `postMessage` |
| 보낸 쪽 확인 | `frameInfo.isMainFrame`과 `securityOrigin`을 직접 견준다 | 허용 출처에 웹 출처 하나만 적으면 [WebView가 막는다](https://developer.android.com/develop/ui/views/layout/webapps/native-api-access-jsbridge). `isMainFrame`도 본다 |

- **Android의 `addJavascriptInterface`는 쓰지 않는다.** [모든 프레임에 노출되고](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges) 출처를 가리지 않는다.
- **`addWebMessageListener`가 없는 옛 WebView(82 미만)에서는 웹을 열지 않고** WebView를 업데이트하라는 네이티브 화면을 보인다. 브리지 없이 열면 웹 세션이 끝났을 때 WebView에 비밀번호를 넣게 된다.
- **웹의 자리.** 두 플랫폼의 차이는 `app/native-bridge/`가 감춘다. 열린 시트의 목록은 `shared/back-stack.ts`, 둘의 연결은 `router.tsx`가 맡는다.

### 계약을 세 언어에서 맞추기

- 진실은 `packages/shared/src/native-bridge.ts`의 valibot 스키마다.
- 그 옆에 메시지마다 예시를 담은 `native-bridge.examples.json`을 둔다. 웹, Swift, Kotlin의 테스트가 모두 이 파일을 읽어 자기 타입으로 풀어 본다. 하나라도 어긋나면 CI가 실패한다.
- 웹은 배포 즉시 바뀌지만 앱은 옛 버전이 오래 남는다. 그래서 메시지는 더하기만 하고, 웹은 `capabilities`에 있는 것만 쓰고, 모르는 메시지는 양쪽 모두 버린다.

지금은 메시지가 적어 Swift와 Kotlin 타입을 손으로 쓴다. 코드 생성으로 옮기는 때는 [상세 설계](native-bridge-design.md#타입을-만드는-때)에 있다.

### 여는 주소

- **출처(스킴, 호스트, 포트)가 웹과 똑같은 주소만 WebView에서 연다.** 글자 앞부분으로 견주지 않는다.
- 표를 내는 숨은 WebView만 다르다. 앱이 여는 주소는 BFF의 `/auth/web-session` 하나이고, 브리지를 달지 않고, 그 밖의 이동은 모두 막는다.
  이동이 아닌 `/favicon.ico` 요청은 Android에서 `api.`로 한 번 더 간다.
  두 플랫폼 모두 리다이렉트를 막지 않으면 표 헤더가 같은 사이트의 다른 출처(`app.`)까지 따라간다. 막으면 나가지 않는다.
  iOS는 `decidePolicyFor navigationAction`([T415](tasks/T415-ios-stage-zero-measurements.md)), Android는 `shouldOverrideUrlLoading`([T420](tasks/T420-android-stage-zero-measurements.md))에서 막는다.
- 다른 출처의 `https` 주소는 시스템 브라우저로 연다. 그 밖의 스킴은 열지 않는다.
- iOS는 `WKNavigationDelegate`의 `decidePolicyFor`, Android는 `shouldOverrideUrlLoading`에서 판단한다.
  Android의 이 함수는 [앱이 부른 `loadUrl`과 POST에는 불리지 않는다](https://developer.android.com/reference/android/webkit/WebViewClient). 그래서 `loadUrl`에 넣기 전에 같은 검사를 한다. POST 이동은 웹의 CSP `form-action 'self'`가 막는다.
- **웹에 XSS가 생기면 공격자도 브리지를 부를 수 있다.** 그래서 토큰과 임의 주소 열기는 메시지로 만들지 않는다. 앱이 가진 개인 정보를 웹에 돌려주는 메시지도 만들지 않는다. 웹이 앱에 주는 업무 제목은 알림에 쓰는 사본뿐이다([상세 설계](native-bridge-design.md#앱에-사본이-필요할-때)).

## 결정 4 — 수명은 앱이 챙긴다

### 쿠키를 디스크에 적기 (Android)

**챙기지 않으면 앱이 꺼진 뒤 웹 세션이 끝날 수 있다.**

1. 리프레시 토큰은 갱신마다 바뀌고, 웹은 성공하면 갱신 키를 버린다(`refresh-session.ts`).
2. 새 쿠키가 디스크에 적히기 전에 앱이 죽으면 옛 쿠키만 남는다.
3. 20초 뒤에 온 옛 토큰은 재사용으로 보고 세션을 끝낸다([인증 문서](authentication-architecture.md)).

그러면 앱이 웹 세션을 다시 만들지만([상세 설계](native-bridge-design.md#흐름)), 켤 때마다 그만큼 느려진다.
그래서 `cookies.changed`를 받을 때, 표로 쿠키를 받은 뒤, 그리고 `onStop`에서 [`CookieManager.flush()`](https://developer.android.com/reference/android/webkit/CookieManager#flush())를 부른다.
이 함수는 끝날 때까지 부른 스레드를 막으므로 메인 스레드에서 부르지 않는다. 세 곳 모두 쿠키를 적는 전용 스레드(`AppGraph.cookieWriter`)로 넘긴다([T458](tasks/T458-android-cookie-flush.md)).
에뮬레이터의 WebView 133에서 재니 부르지 않은 쿠키는 30초 뒤에야 디스크에 적혔고, 홈으로 나간 지 2초 뒤에도 적히지 않았다(각 1회). 부르면 6~48ms 만에 적혀 바로 죽여도 남았다(10회 모두, [T420](tasks/T420-android-stage-zero-measurements.md)).
iOS에는 같은 일을 하는 공개 API를 찾지 못했다. 시뮬레이터에서는 받은 지 2초 뒤에 적혔다. 앱만 죽이면 바로 죽여도 새 쿠키가 남았고,
WebKit의 네트워크 프로세스까지 함께 죽이면 1.5초까지는 옛 쿠키만, 2.5초에는 새 쿠키가 남았다([T415](tasks/T415-ios-stage-zero-measurements.md)). 그때는 앱이 웹 세션을 다시 만든다. 실기기에서는 재지 않았다.

### 뒤로 가기

**Android는 묻지 않고 미리 안다.** 시스템의 뒤로 가기 미리 보기는 [앱의 콜백이 꺼져 있을 때만 나온다](https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture). 그래서 콜백을 켤지를 상태로 정해 둔다.

| 상태 | 콜백 | 누르면 |
| --- | --- | --- |
| 시트가 열려 있다(`chrome.changed`) | 켬 | `back.pressed`를 보내 웹이 닫는다 |
| 시트는 없고 웹에 돌아갈 화면이 있다(`chrome.changed`) | 켬 | `back.pressed`를 보내 웹이 `router.history.back()`을 부른다 |
| 둘 다 아니다 | 끔 | 시스템이 앱을 내린다 |

위 표와 `back.pressed`는 Android만의 것이다.

**Android WebView의 `canGoBack()`은 쓰지 않는다.** 에뮬레이터의 WebView 133에서, 사용자가 WebView를 누르지 않고 생긴 이동 뒤에는 `false`이고 `goBack()`도 움직이지 않았다.
Chromium이 [사용자가 누르지 않고 쌓은 기록을 뒤로 가기에서 건너뛰기](https://chromium.googlesource.com/chromium/src/+/133.0.6943.137/docs/history_manipulation_intervention.md) 때문이다. 웹의 `history.back()`에는 적용하지 않는다.
네이티브 탭(`tab.selected`)과 딥링크(`path.opened`)로 옮긴 것이 여기에 든다. 그 뒤 화면을 누르면 `true`가 되지만 `doUpdateVisitedHistory`는 불리지 않았다([T420](tasks/T420-android-stage-zero-measurements.md)).
웹은 TanStack Router의 `router.history.canGoBack()`을 `chrome.changed`에 싣는다. 문서를 새로 읽으면 앱은 시트와 `canGoBack`을 모두 거짓으로 되돌린다.

**iOS는 `back.pressed`를 보내지 않고, 쓸어서 뒤로를 켜고 끄기만 한다.** 시트는 웹 화면에서 닫는다.

- [`allowsBackForwardNavigationGestures`](https://developer.apple.com/documentation/webkit/wkwebview/allowsbackforwardnavigationgestures)를 시트가 닫혀 있을 때만 켠다.
  켜 둔 채 시트를 열고 쓸면 시트가 닫히지 않고 앞 화면으로 간다. 떠 있는 WebView에서 바꿔도 바로 듣는다.
- `chrome.changed`에서 `sheetOpen`만 본다. `canGoBack`은 쓰지 않는다. 문서를 새로 읽어 시트를 닫힘으로 되돌릴 때 제스처도 다시 켠다.
- iOS 26.5 시뮬레이터에서 쓸기는 TanStack Router의 이동을 따랐다. 사용자 활성화 없이 한 `pushState`도 건너뛰지 않았다(쓸기가 26.5와 18.6에서 각 10/10, [T415](tasks/T415-ios-stage-zero-measurements.md)).
  그 밖의 버전과 실기기는 재지 않았다. 건너뛰는 버전이 있으면 iOS도 `back.pressed`로 웹이 처리한다.

### 그 밖의 사건

| 사건 | iOS | Android |
| --- | --- | --- |
| WebView 프로세스가 죽음 | [`webViewWebContentProcessDidTerminate`](https://developer.apple.com/documentation/webkit/wknavigationdelegate/webviewwebcontentprocessdidterminate(_:))에서 다시 읽는다 | `onRenderProcessGone`에서 [WebView를 버리고 새로 만든다](https://developer.android.com/develop/ui/views/layout/webapps/managing-webview). `true`를 돌려주지 않으면 앱도 죽는다 |
| 문서를 못 받음(연결 없음) | `didFailProvisionalNavigation` | `onReceivedError`. 이미지 등에도 불리므로 `isForMainFrame`만 본다 |
| 백그라운드에서 돌아옴 | 앱은 하는 일이 없다 | 같다 |

- 1분에 두 번 죽으면 다시 열지 않고 네이티브 오류 화면과 "다시 시도"를 보인다. 연결이 없을 때도 같은 화면이다. 문서가 `no-store`라 오프라인으로는 열 수 없다.
- 웹이 준 5xx 문서는 웹의 오류 화면을 그대로 보인다.
- 백그라운드에서 SSE가 조용히 끊겼으면 웹이 최대 62.5초 뒤에 안다(`LONGEST_SILENCE_MS`). 재서 늦으면 웹이 `visibilitychange`에서 다시 붙게 한다.
  Android는 에뮬레이터에서 앱이 20초 얼었다 깨어나도 SSE가 끊기지 않고 밀린 것을 바로 받았다. 더 긴 시간과 실제 망은 재지 않았다([T420](tasks/T420-android-stage-zero-measurements.md)).
  iOS 시뮬레이터에서는 약 10초, 1분, 10분 나갔다 오니 0.1초 안에 변경이 보였다(각 1회, [T415](tasks/T415-ios-stage-zero-measurements.md)). iOS가 앱을 실제로 멈췄는지는 확인하지 않아, 끊긴 SSE에 대한 답은 아니다. 실제 망과 1시간도 재지 않았다.

### 안전 영역

앱이 네 변의 안전 영역과 키보드 자리를 모두 비우고 그 안에 WebView를 둔다.

- 웹은 아래쪽만 처리한다(`tab-bar.tsx`의 `safe-area-inset-bottom`). 위쪽 상태 표시줄과 바텀시트 아래쪽은 처리하지 않는다.
- Android는 API 35부터 [앱을 화면 끝까지 그린다](https://developer.android.com/develop/ui/views/layout/edge-to-edge). 비우지 않으면 상태 표시줄과 겹친다.
- Android WebView는 [버전 144부터 전체 화면이 아니어도 안전 영역 값을 웹에 준다](https://developer.android.com/develop/ui/views/layout/webapps/understand-window-insets). 그 전 버전에서는 웹이 믿을 값이 없다. 앱이 비운 만큼은 WebView에 넘기지 않아 두 번 비지 않게 한다.
- 비운 뒤 재니 두 플랫폼 모두 `env()`가 0이라 겹치지 않았고, 키보드 자리까지 비우면 입력 칸이 가려지지 않았다(iOS 26.5 시뮬레이터 [T415](tasks/T415-ios-stage-zero-measurements.md), Android WebView 133 에뮬레이터 [T420](tasks/T420-android-stage-zero-measurements.md)).
  iOS에서는 SwiftUI가 키보드만큼 WebView를 줄였다.
- 대가: 시트의 어두운 배경이 상태 표시줄까지 덮이지 않는다.
- 네이티브 탭바만 예외다. WebView의 아래쪽 위에 겹쳐 놓고, 비운 아래 영역까지 이어 그린다([결정 5](#결정-5--탭바는-그리는-쪽만-바꾼다)).

### 딥링크

`https://app.example.com/tasks/...`를 앱이 연다. 커스텀 스킴은 쓰지 않는다.

- 웹이 `/.well-known/apple-app-site-association`([Associated Domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains))과
  `/.well-known/assetlinks.json`([App Links](https://developer.android.com/training/app-links/verify-applinks))을 내보낸다.
- 아직 `initialize`를 받지 않았으면 그 주소로 WebView를 연다. 받았으면 `path.opened`로 보내 문서를 다시 읽지 않는다. 로그인 여부는 지금처럼 웹의 `beforeLoad`가 정한다.
- `/login`과 `/signup`은 언제나 서버가 그린다([인증](authentication-architecture.md)). 그래서 딥링크로 이 문서를 바로 열면 앱 안의 판단을 거치지 않고 웹 로그인 화면이 보인다. 1단계 완료 기준은 이 경우를 다루지 않는다. 3단계에서 Associated Domains의 `components`와 App Links의 경로에서 `/login`과 `/signup`을 빼, 이 주소들이 앱 밖에서 열리게 해 닫는다.

## 결정 5 — 탭바는 그리는 쪽만 바꾼다

```
브라우저                         앱
┌──────────────┐                ┌──────────────┐
│ 화면 (웹)     │                │ 화면 (웹)     │  ← 같은 WebView 하나
├──────────────┤                ├──────────────┤
│ 탭바 (웹)     │                │ 탭바 (네이티브) │  ← WebView 위에 겹친다
└──────────────┘                └──────────────┘
```

**지금 탭의 진실은 언제나 웹의 주소다.** 네이티브 탭바는 누른 것을 알리고, 웹이 알려 준 것을 보인다.

1. 탭을 누르면 앱이 `tab.selected`를 보낸다.
2. 웹은 웹 탭바를 눌렀을 때와 같은 함수로 이동한다. 프로젝트 상세에서 프로젝트 탭을 누르면 목록으로 가는 규칙도 그대로다.
3. 주소가 바뀌면 웹이 `chrome.changed`를 보내고, 앱은 그 탭을 켠다. 뒤로 가기, 딥링크, 로그아웃으로 바뀐 것도 같은 길로 온다.

### 누가 그릴지 정하기

- 앱은 User-Agent 끝에 `TooDayTabs/1`을 붙인다(iOS [`applicationNameForUserAgent`](https://developer.apple.com/documentation/webkit/wkwebviewconfiguration/applicationnameforuseragent),
  Android [`setUserAgentString`](https://developer.android.com/reference/android/webkit/WebSettings#setUserAgentString(java.lang.String))). 첫 문서를 부르기 전에 정한다.
- 이 표시의 뜻은 "앱이 탭바를 그린다" 하나다. 앱 안인지는 이 표시가 아니라 브리지로 안다([상세 설계](native-bridge-design.md#1-계층)). 1단계 앱은 붙이지 않는다.
- 웹은 서버와 브라우저에서 같은 값을 읽는다. `__root.tsx`의 `resolveRequestLocale`과 같은 방식이다. 그래서 웹 탭바가 잠깐 보였다 사라지지 않고, 하이드레이션도 어긋나지 않는다. 문서가 `no-store`라 둘이 섞여 캐시되지 않는다.
- 숫자는 탭 구성의 버전이고 `packages/shared`에 둔다. 탭을 더하거나 빼면 올린다. **버전이 웹과 다르면 웹이 탭바를 그리고 `tab: null`을 보낸다.** 그래서 업데이트하지 않은 앱에서도 새 탭을 쓸 수 있다.
- 이 표시는 누구나 꾸밀 수 있으므로 탭바를 그릴지에만 쓴다. 세션, 인증, 권한에 쓰지 않고 BFF는 읽지 않는다. 문서가 `no-store`라 공유 캐시에 섞이지 않는다.

### 보이고 숨기기

- **탭바는 `tab`이 있고 시트가 닫혔을 때만 보인다.** `tab`은 `_tabs` 아래의 화면에서만 있고 업무 상세, 설정, 로그인에서는 `null`이다.
- **숨겨도 WebView의 크기는 바꾸지 않는다.** 웹은 `_tabs`의 푸터 자리에 탭바 대신 `tabBarHeight`만큼의 빈칸을 둔다. 시트가 열리면 탭바만 아래로 내려가고 웹의 배치는 움직이지 않는다.
  `tabBarHeight`는 WebView와 겹치는 높이다. 바뀌면(화면 회전 등) `layout.changed`를 보낸다.
  서버가 빈칸을 그릴 때는 `tabBarHeight`를 모르므로 기본 높이를 두고 연결 뒤 맞춘다. 운영에서는 `_tabs`를 서버에서 그리지 않는다(T292).
  기본 높이는 56px이다. 연결 답에 `tabBarHeight`가 있으면 그것을, 뒤에 온 `layout.changed`가 있으면 그것을 쓴다(T475).
- **웹을 다시 읽거나 웹이 죽으면** 앱은 탭바를 숨기고 다음 `chrome.changed`를 기다린다.

### 바꿀 코드

| 곳 | 내용 |
| --- | --- |
| `packages/shared/src/native-bridge.ts` | 탭 이름(`today`, `projects`, `insights`), 탭 구성 버전, 위 메시지 |
| `routes/_app/_tabs/-app-tab-bar.tsx` | 탭을 고르는 함수를 떼어 웹 탭바와 `tab.selected`가 함께 쓴다. `TAB_PATH`는 shared의 탭 이름을 모두 갖도록 `satisfies`로 묶는다 |
| `routes/_app/_tabs/route.tsx` | 웹 탭바와 빈칸 가운데 하나를 그린다 |
| `__root.tsx` | 누가 탭바를 그리는지 정한다 |
| iOS | 혼자 쓰는 [`UITabBar`](https://developer.apple.com/documentation/uikit/uitabbar). `UITabBarController`와 SwiftUI `TabView`는 탭마다 화면을 따로 두므로 쓰지 않는다 |
| Android | [`BottomNavigationView`](https://developer.android.com/reference/com/google/android/material/bottomnavigation/BottomNavigationView) |

탭의 글자와 아이콘은 앱에도 둔다. 이것이 두 벌이 되는 유일한 것이다.

| 기각한 대안 | 까닭 |
| --- | --- |
| 탭마다 WebView와 이동 기록([Hotwire Native](https://native.hotwired.dev/ios/tabs)의 방식) | 업무 캐시와 SSE 연결이 탭 수만큼 는다. 탭마다 스크롤과 이동 기록이 남는 장점은 포기한다 |
| 앱 전용 웹 주소나 빌드 | 같은 웹을 제공한다는 목적과 어긋나고 배포가 둘이 된다 |
| 네이티브가 지금 탭을 기억하기 | 뒤로 가기나 딥링크 뒤에 웹과 어긋난다 |
| 주입한 CSS로 웹 탭바를 숨기기 | 웹의 구조가 바뀌면 조용히 깨진다 |

## 저장소에서 함께 바꿀 곳

| 곳 | 까닭 |
| --- | --- |
| `biome.json` | `**/*.json`을 모두 검사해 Xcode가 만드는 `Contents.json`도 걸린다. `!native`를 더한다 |
| `.gitignore` | Xcode와 Gradle의 빌드 산출물, 서명 키 |
| `.github/workflows/native.yml` | iOS. macOS 러너에서 수동 실행(`workflow_dispatch`)으로만 돈다. 평소에는 로컬 `xcodebuild test`가 대신한다([T437](tasks/T437-skip-ios-ci.md)) |
| `.github/workflows/native-android.yml` | Android. Ubuntu 러너에서 수동 실행으로만 돈다. 평소에는 로컬 Gradle 검사와 에뮬레이터 테스트가 대신한다([T437](tasks/T437-skip-ios-ci.md)) |
| `.github/dependabot.yml` | Gradle 의존성과 Gradle Wrapper(`native/android`) |

`apps/*` 밖이라 Dockerfile, 워크스페이스, 이미지 빌드(`images.yml`)는 바꾸지 않는다.

## iOS 앱 열기

`native/ios`에는 네이티브 로그인, 웹을 띄우는 WebView, [여는 주소](#여는-주소)의 규칙, 브리지, 오류 화면이 있다. 뒤로 가기는 아직 없다.

- `WebShell`이 WebView의 주인이다. 만들 때 브리지 처리기를 달고, `start()`로 웹 출처를 연다([브리지의 입구](native-bridge-design.md#앱의-입구)).
- 처리기는 `WebShell`을 강하게 잡지 않는다. `WebShell` → WebView → 사용자 스크립트 컨트롤러 → transport → Dispatcher → 처리기로 이어져, 처리기가 `WebShell`을 쥐면 순환이 생겨 풀리지 않는다.
- 웹 콘텐츠 프로세스가 죽으면 같은 WebView에서 다시 읽는다. 1분 안에 두 번 죽거나 첫 문서를 받지 못하면 오류 화면과 "다시 시도"를 보인다. 다른 이동에 밀려 취소된 이동(`NSURLErrorCancelled`)과, 앱이 밖으로 보낸 리다이렉트를 막아 끊긴 이동(`WebKitErrorDomain` 102)은 실패로 보지 않는다.
  오류 화면은 첫 문서만이 아니라 웹 화면의 주 문서 이동이 실패할 때마다 보인다(T472).
- 표를 바꾸는 숨은 WebView는 `WebShell`과 `LinkPolicy`를 다시 쓰지 않고 자기 정책을 갖는다.

1. `bun run dev`로 웹과 BFF를 띄운다.
2. Xcode로 `native/ios/TooDay.xcodeproj`를 열고 시뮬레이터에서 실행한다.

| 빌드 | 설정 파일 | `WEB_ORIGIN` | `BFF_ORIGIN` |
| --- | --- | --- | --- |
| Debug | `Config/Debug.xcconfig` | `http://localhost:3000` | `http://localhost:3002` |
| Release | `Config/Release.xcconfig` | `https://app.example.com` | `https://api.example.com`. 둘 다 출시 전에 실제 값으로 바꾼다 |

- `WEB_ORIGIN`과 `BFF_ORIGIN`은 스킴, 호스트, 포트만 적는다. `https`만 되고, Debug에서는 `http://localhost`도 된다. 틀리면 앱이 시작할 때 멈춘다. `BFF_ORIGIN`은 앱이 로그인하고 표를 받는 BFF다(T444).
- xcconfig는 `//`를 주석으로 읽으므로 `https:/$()/app.example.com`처럼 적는다.
- Swift 파일은 `TooDay/`나 `TooDayTests/`에 넣으면 프로젝트에 들어간다. `project.pbxproj`는 고치지 않는다.
- 새 창은 `target="_blank"` 링크만 다룬다. `window.open`은 `WKUIDelegate`가 없어 아무 일도 하지 않는다. 지금 웹에는 둘 다 없다.
- 테스트는 `.github/workflows/native.yml`의 `xcodebuild test`로 돌린다. Keychain을 쓰는 테스트가 있어 서명을 끄지 않고 로컬 서명(`CODE_SIGN_IDENTITY=-`)으로 빌드한다. 서명이 없으면 Keychain이 `-34018`로 거절한다.
- 로컬에서도 같은 명령을 쓴다. macOS 27에서는 Xcode 27 이상이 필요하다. Xcode 26.6의 `xcodebuild test`는 테스트 실행기에 붙지 못한다([T419](tasks/T419-ios-web-shell.md), [T436](tasks/T436-ios-token-vault.md)).

## Android 앱 열기

`native/android`에는 네이티브 로그인, 웹을 띄우는 WebView, [여는 주소](#여는-주소)의 규칙, 브리지, 오류 화면이 있다. 뒤로 가기는 아직 없다.
렌더러가 죽으면 WebView를 버리고 새로 만든다. 1분 안에 두 번 죽거나 첫 문서를 받지 못하면 오류 화면과 "다시 시도"를 보인다(T471).
`allowBackup=false`는 [Android 12 이상의 기기 간 이전을 막지 않는다](https://developer.android.com/about/versions/12/behavior-changes-12#backup-restore). 그래서 WebView 쿠키(`app_webview`)도 새 기기로 옮겨질 수 있다. a4에서 `dataExtractionRules`로 막는다.

1. `bun run dev`로 웹과 BFF를 띄운다.
2. 에뮬레이터를 켜고 `adb reverse tcp:3000 tcp:3000`과 `adb reverse tcp:3002 tcp:3002`로 에뮬레이터의 `localhost:3000`(웹)과 `localhost:3002`(BFF)를 맥에 잇는다. debug는 평문 HTTP를 `localhost`에만 허용해 `10.0.2.2`로는 안 된다.
3. `native/android`에서 `./gradlew installDebug`로 깔고 앱을 연다. 명령마다 `JAVA_HOME`(JDK 17)과 `ANDROID_HOME`을 준다.

에뮬레이터 시험(`connectedDebugAndroidTest`)은 에뮬레이터의 `localhost:3000`에 시험용 웹 서버를 띄운다. 시험 전에 `adb reverse --remove tcp:3000`으로 2번의 연결을 지운다.

| 빌드 | `WEB_ORIGIN`(`BuildConfig`) | `BFF_ORIGIN`(`BuildConfig`) | 평문 HTTP |
| --- | --- | --- | --- |
| debug | `http://localhost:3000` | `http://localhost:3002` | `src/debug`의 network security config가 `localhost`에만 허용한다 |
| release | `https://app.example.com` | `https://api.example.com`. 둘 다 출시 전에 실제 값으로 바꾼다 | 허용하지 않는다(대상 API 28부터의 기본값) |

- `WEB_ORIGIN`과 `BFF_ORIGIN`은 스킴, 호스트, 포트만 적는다. `https`만 되고, debug에서는 `http://localhost`도 된다. 틀리면 앱이 시작할 때 멈춘다. `BFF_ORIGIN`은 앱이 로그인하고 표를 받는 BFF다(T449, T454).
- 주소의 출처는 WebView가 준 `WebResourceRequest.url`(`android.net.Uri`)의 스킴, 호스트, 포트로 만든다. `java.net.URI`는 `?q=a|b`, `#a#b` 같은 WebView의 올바른 주소를 읽지 못해 쓰지 않는다. 설정값 `WEB_ORIGIN`만 `java.net.URI`로 엄격하게 읽는다.
- 표를 내는 숨은 WebView(a5)는 `WebShell`과 `LinkPolicy`를 다시 쓰지 않고 자기 정책을 갖는다.
- `addWebMessageListener`가 없거나 WebView 패키지가 없으면 웹을 열지 않고 업데이트 화면을 보인다. 버튼은 지금 WebView 패키지의 Play 페이지를 연다.
- 같은 출처의 `target="_blank"`는 같은 WebView에서 연다(`setSupportMultipleWindows(false)`). 다른 출처의 `https` 하위 프레임은
  [`shouldOverrideUrlLoading`에 오지 않는다](https://developer.android.com/reference/android/webkit/WebViewClient#shouldOverrideUrlLoading%28android.webkit.WebView,%20android.webkit.WebResourceRequest%29). 이것은 웹의 CSP `default-src 'self'`(`apps/web/src/app/security-headers.ts`)가 막는다.
- 버전은 `gradle/libs.versions.toml` 한 곳에 정확한 값으로만 적는다. 플러그인도 같다. `+`, 범위, `latest.*`는 `failOnNonReproducibleResolution()` 때문에
  빌드가 실패한다. 플러그인은 [루트의 스크립트 classpath로 해석되므로](https://docs.gradle.org/8.14.3/userguide/plugins.html) 루트 `buildscript`의 설정에도 같은 규칙을 건다([Gradle](https://docs.gradle.org/8.14.3/dsl/org.gradle.api.artifacts.ResolutionStrategy.html#org.gradle.api.artifacts.ResolutionStrategy:failOnNonReproducibleResolution%28%29)). 실제로 라이브러리에 `1.14.+`와 `latest.release`, AGP와 Kotlin 플러그인에 `+`를 넣으면 빌드가 실패했다. 코드에서 직접 쓰는 라이브러리는 직접 선언한다.
- Gradle은 레포의 Wrapper(8.14.3)로 돌린다. 배포판 sha256을 `gradle-wrapper.properties`에 적어 받은 파일을 검사하고([Gradle Wrapper](https://docs.gradle.org/8.14.3/userguide/gradle_wrapper.html#sec:verification)),
  CI의 `setup-gradle`이 `gradle-wrapper.jar`를 검사한다.
- `gradle.properties`가 AGP의 SDK 자동 설치와 JDK 자동 받기를 끈다. SDK는 platform 36과 build-tools 36.1.0을 미리 깔아 둔다.
- 테스트는 `./gradlew testDebugUnitTest`(JVM)와 `connectedDebugAndroidTest`(에뮬레이터)다. CI는 `.github/workflows/native-android.yml`이다.

## 스토어 심사

- **Apple 4.2가 가장 큰 위험이다.** 앱은 [웹사이트를 다시 포장한 것 이상이어야 한다](https://developer.apple.com/app-store/review/guidelines/#minimum-functionality). 1~3단계만으로 통과한다고 볼 근거는 없다.
  업무 시각 알림을 첫 출시에 넣기를 권한다. 기기에 예약하는 것으로 시작하면 BFF에 발송 기능이 필요 없다([상세 설계](native-bridge-design.md#업무-시각-알림--기기에서-먼저)). 이것으로 통과한다는 보장은 없다.
- 계정 삭제는 웹 설정에서 네이티브 화면을 열어 한다. 소셜 로그인은 없다.
- Google Play는 [주인의 허락 없이 웹사이트를 WebView로 보여 주는 앱](https://support.google.com/googleplay/android-developer/answer/9899034)을 금지한다. 우리 사이트라 해당하지 않는다.

## 단계

| 단계 | 내용 | 끝났다고 보는 기준 |
| --- | --- | --- |
| 0 | 버릴 시제품으로 아래를 잰다 | 표의 답이 모두 있다 |
| 1 | BFF의 이어진 세션과 표, 네이티브 로그인·가입·비밀번호 변경·계정 삭제, 두 앱의 껍데기: WebView, 여는 주소, 안전 영역, 오류·종료 복구, 브리지 연결과 `cookies.changed` | 로그인한 채 앱을 죽였다 켜도 로그인이 남는다. 웹 세션만 끊으면 다시 로그인하지 않고 이어진다. 로그아웃하면 둘 다 끝난다. 웹 세션이 없거나 끝나도, 표 교환이 실패해도 WebView에 웹의 `/login`이 보이지 않는다 |
| 2 | 네이티브 탭바와 뒤로 가기 | 탭, 상세, 시트를 오가고 뒤로 가도 켜진 탭이 화면과 같다. 브라우저에서는 웹 탭바가 그대로다 |
| 3 | 딥링크 | 앱이 꺼진 때와 떠 있는 때 모두 그 화면이 열린다 |
| 4 | 업무 시각 알림과 스토어 제출 | 심사 통과 |

단계마다 태스크로 나눈다. iOS 빌드와 시뮬레이터에는 Xcode가 있는 Mac이 필요하다.

### 먼저 잴 것 — 0단계

| 물음 | 아니면 |
| --- | --- |
| 두 플랫폼 모두 `app.`에서 `api.`의 `__Host-` 쿠키가 저장되고 실리는가 | 결정 2를 다시 본다 |
| 로그인·갱신 직후 앱을 강제로 죽여도 새 쿠키가 남는가. iOS는 얼마나 걸리는가(iOS 실기기에서 다시 잰다) | 웹 세션이 끝나도 앱이 다시 만든다. 얼마나 자주 그러는지 본다 |
| `callAsyncJavaScript`가 웹의 CSP 아래에서 도는가 | `evaluateJavaScript`도 재고 길을 다시 고른다 |
| `canGoBack()`, `doUpdateVisitedHistory`, iOS의 쓸어서 뒤로가 TanStack Router의 이동을 따르는가 | 웹이 `router.history`로 처리하고 상태를 앱에 알린다 |
| 탭을 눌러 화면이 바뀌기까지와, 시트와 탭바의 움직임이 어긋나 보이지 않는가 | 누른 탭을 먼저 켜고 웹의 답으로 고친다. 시트와 탭바의 시간을 맞춘다 |
| 백그라운드 1분·10분·1시간 뒤 돌아와 변경이 보이기까지 얼마인가 | 웹이 `visibilitychange`에서 다시 붙는다 |
| 앱이 비운 안전 영역에 웹의 `env()` 여백이 겹치지 않는가. 키보드가 입력 칸을 가리지 않는가 | 한쪽만 비우게 나눈다 |
| iOS에서 `head`의 첫 인라인 스크립트가 돌 때 `window.webkit.messageHandlers.tooday`가 이미 있는가. Android는 문서대로 페이지가 로드를 시작하면 바로 있는지 확인만 한다 | `router.tsx`가 라우터를 만들 때 있는지 잰다. 그때도 없으면 연결 시점을 다시 고른다 |
| 두 플랫폼에서 클라이언트 시작부터 `initialize` 답까지와, 같은 때 시작한 `getCurrentUser`가 걸리는 시간 | 앞의 것이 길면 사용자가 있을 때는 연결을 기다리지 않고, 사용자가 없을 때만 기다린다. 능력에 따른 화면은 연결 뒤에 바뀐다 |
| 기본 WebView 그대로인 API 26 에뮬레이터에서 `WEB_MESSAGE_LISTENER`가 없는 것으로 나오는가 | 판별식보다 시험 환경을 의심한다. 다른 방법으로 옛 WebView를 만들어 막는 화면을 시험한다 |
| 2단계: 붙인 UA가 첫 문서, 다시 읽기, 링크 이동, 프로세스 종료 뒤 다시 연 문서의 요청 헤더와 `navigator.userAgent` 모두에 실리는가(두 플랫폼) | 빠지는 길에서는 웹 탭바가 보인다. 표시를 붙이는 자리를 다시 고른다 |
| 2단계: 세로와 가로에서 `tabBarHeight`(iOS `UITabBar`, Android `BottomNavigationView`)가 얼마인가 | 서버가 그릴 빈칸의 기본 높이를 정하는 데 쓴다. 재기 전에는 `_tabs`를 서버에서 그리지 않는 지금 배치를 유지한다 |

Android의 답은 에뮬레이터에서 잰 [T420](tasks/T420-android-stage-zero-measurements.md)에 있다. 표의 마지막 다섯 줄(T421) 가운데 앞 두 줄은 일부만 닿는다.
본문의 인라인 스크립트가 돌 때 `window.tooday`가 있었고, 프로세스 시작부터 웹이 첫 메시지를 보낼 때까지를 쟀다. `getCurrentUser`와 나란히 재지는 않았다. 나머지 세 줄은 재지 않았다.

iOS의 답은 시뮬레이터에서 잰 [T415](tasks/T415-ios-stage-zero-measurements.md)에 있다. 실기기에서 다시 잴 것도 거기에 적었다.
