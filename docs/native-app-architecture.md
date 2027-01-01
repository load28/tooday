# 네이티브 앱(WebView) 아키텍처 설계

> 상태: **설계 제안(미구현)**. Swift로 만든 iOS 앱과 Kotlin으로 만든 Android 앱이 `apps/web`을 WebView로 띄우는 구조와 그 근거를 남긴다.
> 실기기에서 재지 않은 것은 [먼저 잴 것](#먼저-잴-것--0단계)에 모았다.

## 한눈에

```
native/ios      Swift  · WKWebView ─┐
                                    ├─ https://app.example.com (apps/web) ── https://api.example.com (apps/bff)
native/android  Kotlin · WebView   ─┘     세션 쿠키는 WebView의 쿠키 저장소에만 있다
        ▲
        └── 메시지: 계약은 packages/shared 한 곳, 두 앱은 같은 예시 JSON으로 검사한다
```

| 결정 | 내용 |
| --- | --- |
| 1. 역할 | 화면과 업무는 모두 웹이 그린다. 앱은 웹이 못 하는 것만 한다 |
| 2. 세션 | 앱은 토큰을 갖지 않는다. 웹의 httpOnly 쿠키를 그대로 쓴다 |
| 3. 브리지 | 플랫폼의 공식 메시지 API만 쓰고, 비밀과 인증은 싣지 않는다 |
| 4. 수명 | 쿠키 기록, 프로세스 종료, 뒤로 가기, 딥링크를 앱이 챙긴다 |

BFF의 코드는 바꾸지 않는다.

## 결정 1 — 얇은 네이티브 앱 둘

| | iOS | Android |
| --- | --- | --- |
| 언어와 화면 | Swift, SwiftUI가 `WKWebView`를 감싼다(`UIViewRepresentable`) | Kotlin, Activity 하나와 `WebView` 하나 |
| 최소 버전 | iOS 16.4. 이때부터 [Safari로 WebView를 들여다볼 수 있다](https://developer.apple.com/documentation/webkit/wkwebview/isinspectable) | Android 8.0(API 26). 이때부터 [렌더러가 죽은 것을 알 수 있다](https://developer.android.com/reference/android/webkit/WebViewClient) |
| 대상 버전 | 제출할 때의 Xcode 기본값 | API 36. [Google Play가 요구한다](https://developer.android.com/google/play/requirements/target-sdk) |
| 더하는 라이브러리 | 없음 | `androidx.webkit`, `androidx.activity` |

```
native/
  ios/TooDay/       App · WebShell · Bridge · Links     + TooDayTests
  android/app/      MainActivity · webshell · bridge · links   + test
```

- **`apps/` 밖에 둔다.** `apps/*`는 Bun 워크스페이스이고, `scripts/lint-deps.mjs`는 그 아래 모든 폴더에 `tsconfig.json`이 있다고 본다.
- **화면 이동은 TanStack Router가 계속 맡는다.** 앱에는 WebView 화면과 오류 화면만 있다.
- **Android는 화면 회전 등으로 Activity를 다시 만들지 않게 한다**(`android:configChanges`). 다시 만들면 [WebView도 없어진다](https://developer.android.com/develop/ui/views/layout/webapps/webview). `saveState`가 쓰던 글까지 되살린다는 근거는 찾지 못했다.

| 기각한 대안 | 까닭 |
| --- | --- |
| SwiftUI의 `WebPage` | [iOS 26부터](https://developer.apple.com/documentation/webkit/webpage)만 쓸 수 있다 |
| 탭바와 화면 일부를 네이티브로 | 같은 화면을 세 번 만들고, 이미 있는 웹 탭바(T030)와 상태를 맞춰야 한다 |
| 탭마다 WebView 하나 | 문서가 셋이면 업무 캐시와 SSE 연결도 셋이다 |
| 웹 빌드를 앱에 넣기 | 웹은 SSR과 요청별 CSP nonce를 쓴다(`apps/web/src/start.ts`). 출처가 바뀌어 쿠키와 `Origin` 검사도 깨진다 |

## 결정 2 — 앱은 토큰을 갖지 않는다

WebView가 여는 것은 웹의 실제 출처다. 그래서 로그인, 갱신, 로그아웃이 브라우저와 같은 코드와 쿠키로 돈다.

- iOS는 기본 저장소(`WKWebsiteDataStore.default()`)를 쓴다. 이 저장소는 [데이터를 디스크에 남긴다](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/default()).
- Android WebView는 [기본으로 쿠키를 받는다](https://developer.android.com/reference/android/webkit/CookieManager). 다른 사이트의 쿠키는 기본으로 막는데, 웹과 API는 같은 사이트라 켜지 않는다.
- 쿠키는 httpOnly라 웹의 JS에 토큰이 닿지 않는다. 앱의 코드는 쿠키 저장소를 읽을 수 있지만 읽지 않는다.
- `X-Client: native`와 Bearer 길은 그대로 두되 쓰지 않는다. 앱이 BFF를 직접 불러야 하는 기능(위젯 등)이 생길 때의 자리다.

[인증 문서](authentication-architecture.md)의 "네이티브/웹뷰 브릿지는 쿠키를 못 쓴다"는 앱의 코드가 BFF를 직접 부를 때의 이야기다. 구현할 때 그 문장도 고친다.

| 기각한 대안 | 까닭 |
| --- | --- |
| 앱이 토큰을 갖고 브리지로 웹에 넘기기 | 토큰이 웹의 JS에 닿아 T051이 막은 XSS 탈취가 다시 열린다 |
| 앱이 토큰을 갖고 WebView에 쿠키로 심기 | 회전하는 리프레시 토큰의 주인이 둘이 된다. 늦은 쪽이 옛 토큰을 내면 재사용으로 보고 세션이 끝난다 |
| 웹의 요청을 앱이 대신 보내기 | 요청, 취소, SSE를 브리지 위에 다시 만들어야 한다 |

### 배포가 지킬 조건

- **웹과 API는 같은 등록 도메인 아래에 둔다**(`app.example.com`, `api.example.com`). 쿠키가 `SameSite=Lax`이고 BFF 응답이
  `Cross-Origin-Resource-Policy: same-site`라 지금도 필요한 조건이다.
- **두 호스트의 DNS는 같은 ALB를 같은 방식으로 가리킨다.** API만 CNAME으로 다른 도메인을 가리키면 WebKit이
  [응답 쿠키의 수명을 7일로 줄인다](https://webkit.org/tracking-prevention/). 둘의 CNAME이 같으면 줄이지 않는다. 이 ITP는 [WKWebView에 기본으로 켜져 있다](https://webkit.org/blog/10882/app-bound-domains/).

## 결정 3 — 브리지는 작고, 비밀이 없다

| 방향 | 메시지 | 하는 일 |
| --- | --- | --- |
| 웹 → 앱 | `hello` | 웹이 떴다. 앱은 시작 화면을 걷는다 |
| 웹 → 앱 | `cookies-changed` | 로그인·갱신·로그아웃이 끝났다. Android는 쿠키를 디스크에 적는다 |
| 웹 → 앱 | `sheet-state { open }` | 바텀시트가 열렸거나 닫혔다 |
| 앱 → 웹 | `welcome { capabilities }` | 이 앱이 할 수 있는 일 |
| 앱 → 웹 | `back-pressed` | 열린 시트를 닫는다 |
| 앱 → 웹 | `open-path { path }` | 딥링크로 받은 경로를 연다 |

### 보내고 받는 길

| | iOS | Android |
| --- | --- | --- |
| 웹 → 앱 | [`window.webkit.messageHandlers.tooday.postMessage`](https://developer.apple.com/documentation/webkit/wkscriptmessagehandler) | [`window.tooday.postMessage`](https://developer.android.com/reference/androidx/webkit/WebViewCompat)(`addWebMessageListener`) |
| 앱 → 웹 | [`callAsyncJavaScript`](https://developer.apple.com/documentation/webkit/wkwebview/callasyncjavascript(_:arguments:in:contentworld:)). 값은 `arguments`로 넘겨 문자열로 코드를 만들지 않는다 | `hello` 때 받은 `JavaScriptReplyProxy`의 `postMessage` |
| 보낸 쪽 확인 | `frameInfo.isMainFrame`과 `securityOrigin`을 직접 견준다 | 허용 출처에 웹 출처 하나만 적으면 [WebView가 막는다](https://developer.android.com/develop/ui/views/layout/webapps/native-api-access-jsbridge). `isMainFrame`도 본다 |

- **Android의 `addJavascriptInterface`는 쓰지 않는다.** [모든 프레임에 노출되고](https://developer.android.com/privacy-and-security/risks/insecure-webview-native-bridges) 출처를 가리지 않는다.
- **`addWebMessageListener`가 없는 옛 WebView(82 미만)에서는 브리지 없이 돈다.** 웹은 브라우저에서처럼 움직인다.
- **웹의 자리.** 두 플랫폼의 차이는 `app/native-bridge.ts`가 감춘다. 열린 시트의 목록은 `shared/back-stack.ts`, 둘의 연결은 `router.tsx`가 맡는다.

### 계약을 세 언어에서 맞추기

- 진실은 `packages/shared/src/native-bridge.ts`의 valibot 스키마다.
- 그 옆에 메시지마다 예시를 담은 `native-bridge.examples.json`을 둔다. 웹, Swift, Kotlin의 테스트가 모두 이 파일을 읽어 자기 타입으로 풀어 본다. 하나라도 어긋나면 CI가 실패한다.
- 웹은 배포 즉시 바뀌지만 앱은 옛 버전이 오래 남는다. 그래서 메시지는 더하기만 하고, 웹은 `capabilities`에 있는 것만 쓰고, 모르는 메시지는 양쪽 모두 버린다.

메시지가 여섯이라 Swift와 Kotlin 타입은 손으로 쓴다. 코드 생성은 도구를 하나 더 들이는 만큼의 이득이 없다.

### 여는 주소

- **출처(스킴, 호스트, 포트)가 웹과 똑같은 주소만 WebView에서 연다.** 글자 앞부분으로 견주지 않는다.
- 다른 출처의 `https` 주소는 시스템 브라우저로 연다. 그 밖의 스킴은 열지 않는다.
- iOS는 `WKNavigationDelegate`의 `decidePolicyFor`, Android는 `shouldOverrideUrlLoading`에서 판단한다.
  Android의 이 함수는 [앱이 부른 `loadUrl`과 POST에는 불리지 않는다](https://developer.android.com/reference/android/webkit/WebViewClient). 그래서 `loadUrl`에 넣기 전에 같은 검사를 한다. POST 이동은 웹의 CSP `form-action 'self'`가 막는다.
- **웹에 XSS가 생기면 공격자도 브리지를 부를 수 있다.** 그래서 토큰, 개인 정보, 임의 주소 열기는 메시지로 만들지 않는다.

## 결정 4 — 수명은 앱이 챙긴다

### 쿠키를 디스크에 적기 (Android)

**챙기지 않으면 앱이 꺼진 뒤 로그아웃될 수 있다.**

1. 리프레시 토큰은 갱신마다 바뀌고, 웹은 성공하면 갱신 키를 버린다(`refresh-session.ts`).
2. 새 쿠키가 디스크에 적히기 전에 앱이 죽으면 옛 쿠키만 남는다.
3. 20초 뒤에 온 옛 토큰은 재사용으로 보고 세션을 끝낸다([인증 문서](authentication-architecture.md)).

그래서 `cookies-changed`를 받을 때와 `onStop`에서 [`CookieManager.flush()`](https://developer.android.com/reference/android/webkit/CookieManager#flush())를 부른다.
이 함수는 끝날 때까지 부른 스레드를 막으므로 메인 스레드에서 부르지 않는다.
iOS에는 같은 일을 하는 공개 API를 찾지 못했다. 0단계에서 잰다.

### 뒤로 가기

**Android는 묻지 않고 미리 안다.** 시스템의 뒤로 가기 미리 보기는 [앱의 콜백이 꺼져 있을 때만 나온다](https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture). 그래서 콜백을 켤지를 상태로 정해 둔다.

| 상태 | 콜백 | 누르면 |
| --- | --- | --- |
| 시트가 열려 있다(`sheet-state`) | 켬 | `back-pressed`를 보내 웹이 닫는다 |
| 시트는 없고 `canGoBack()`이 참이다 | 켬 | `goBack()` |
| 둘 다 아니다 | 끔 | 시스템이 앱을 내린다 |

`canGoBack()`은 `doUpdateVisitedHistory`에서 다시 읽는다. 문서를 새로 읽으면 시트 상태는 닫힘으로 되돌린다.
iOS는 [`allowsBackForwardNavigationGestures`](https://developer.apple.com/documentation/webkit/wkwebview/allowsbackforwardnavigationgestures)를 켠다.

### 그 밖의 사건

| 사건 | iOS | Android |
| --- | --- | --- |
| WebView 프로세스가 죽음 | [`webViewWebContentProcessDidTerminate`](https://developer.apple.com/documentation/webkit/wknavigationdelegate/webviewwebcontentprocessdidterminate(_:))에서 다시 읽는다 | `onRenderProcessGone`에서 [WebView를 버리고 새로 만든다](https://developer.android.com/develop/ui/views/layout/webapps/managing-webview). `true`를 돌려주지 않으면 앱도 죽는다 |
| 문서를 못 받음(연결 없음) | `didFailProvisionalNavigation` | `onReceivedError`. 이미지 등에도 불리므로 `isForMainFrame`만 본다 |
| 백그라운드에서 돌아옴 | 앱은 하는 일이 없다 | 같다 |

- 1분에 두 번 죽으면 다시 열지 않고 네이티브 오류 화면과 "다시 시도"를 보인다. 연결이 없을 때도 같은 화면이다. 문서가 `no-store`라 오프라인으로는 열 수 없다.
- 웹이 준 5xx 문서는 웹의 오류 화면을 그대로 보인다.
- 백그라운드에서 SSE가 조용히 끊겼으면 웹이 최대 62.5초 뒤에 안다(`LONGEST_SILENCE_MS`). 재서 늦으면 웹이 `visibilitychange`에서 다시 붙게 한다.

### 안전 영역

앱이 네 변의 안전 영역과 키보드 자리를 모두 비우고 그 안에 WebView를 둔다.

- 웹은 아래쪽만 처리한다(`tab-bar.tsx`의 `safe-area-inset-bottom`). 위쪽 상태 표시줄과 바텀시트 아래쪽은 처리하지 않는다.
- Android는 API 35부터 [앱을 화면 끝까지 그린다](https://developer.android.com/develop/ui/views/layout/edge-to-edge). 비우지 않으면 상태 표시줄과 겹친다.
- Android WebView는 [버전 144부터 전체 화면이 아니어도 안전 영역 값을 웹에 준다](https://developer.android.com/develop/ui/views/layout/webapps/understand-window-insets). 그 전 버전에서는 웹이 믿을 값이 없다. 앱이 비운 만큼은 WebView에 넘기지 않아 두 번 비지 않게 한다.
- 대가: 시트의 어두운 배경이 상태 표시줄까지 덮이지 않는다.

### 딥링크

`https://app.example.com/tasks/...`를 앱이 연다. 커스텀 스킴은 쓰지 않는다.

- 웹이 `/.well-known/apple-app-site-association`([Associated Domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains))과
  `/.well-known/assetlinks.json`([App Links](https://developer.android.com/training/app-links/verify-applinks))을 내보낸다.
- 아직 `hello`를 받지 않았으면 그 주소로 WebView를 연다. 받았으면 `open-path`로 보내 문서를 다시 읽지 않는다. 로그인 여부는 지금처럼 웹의 `beforeLoad`가 정한다.

## 저장소에서 함께 바꿀 곳

| 곳 | 까닭 |
| --- | --- |
| `biome.json` | `**/*.json`을 모두 검사해 Xcode가 만드는 `Contents.json`도 걸린다. `!native`를 더한다 |
| `.gitignore` | Xcode와 Gradle의 빌드 산출물, 서명 키 |
| `.github/workflows/native.yml` | iOS는 macOS 러너, Android는 Ubuntu 러너. `native/**`와 브리지 계약이 바뀔 때만 돈다 |
| `.github/dependabot.yml` | Gradle 의존성 |

`apps/*` 밖이라 Dockerfile, 워크스페이스, 이미지 빌드(`images.yml`)는 바꾸지 않는다.

## 스토어 심사

- **Apple 4.2가 가장 큰 위험이다.** 앱은 [웹사이트를 다시 포장한 것 이상이어야 한다](https://developer.apple.com/app-store/review/guidelines/#minimum-functionality). 1~3단계만으로 통과한다고 볼 근거는 없다.
  푸시 알림(마감 알림)을 첫 출시에 넣기를 권한다. BFF에 기기 토큰 저장과 발송이 필요하므로 따로 설계한다.
- 계정 삭제는 웹 설정 화면에 이미 있다. 소셜 로그인은 없다.
- Google Play는 [주인의 허락 없이 웹사이트를 WebView로 보여 주는 앱](https://support.google.com/googleplay/android-developer/answer/9899034)을 금지한다. 우리 사이트라 해당하지 않는다.

## 단계

| 단계 | 내용 | 끝났다고 보는 기준 |
| --- | --- | --- |
| 0 | 버릴 시제품으로 아래를 잰다 | 표의 답이 모두 있다 |
| 1 | 두 앱의 껍데기: WebView, 여는 주소, 안전 영역, 오류·종료 복구, `hello`·`cookies-changed` | 로그인한 채 앱을 죽였다 켜도 로그인이 남는다 |
| 2 | 뒤로 가기와 나머지 브리지 | 시트, 상세, 탭에서 뒤로 가기가 차례로 된다 |
| 3 | 딥링크 | 앱이 꺼진 때와 떠 있는 때 모두 그 화면이 열린다 |
| 4 | 푸시 알림(따로 설계)과 스토어 제출 | 심사 통과 |

단계마다 태스크로 나눈다. iOS 빌드와 시뮬레이터에는 Xcode가 있는 Mac이 필요하다.

### 먼저 잴 것 — 0단계

| 물음 | 아니면 |
| --- | --- |
| 두 플랫폼 모두 `app.`에서 `api.`의 `__Host-` 쿠키가 저장되고 실리는가 | 결정 2를 다시 본다 |
| 로그인·갱신 직후 앱을 강제로 죽여도 새 쿠키가 남는가. iOS는 얼마나 걸리는가 | iOS도 남지 않으면 갱신 키를 버리는 때를 다시 설계한다 |
| `callAsyncJavaScript`가 웹의 CSP 아래에서 도는가 | `evaluateJavaScript`도 재고 길을 다시 고른다 |
| `canGoBack()`, `doUpdateVisitedHistory`, iOS의 쓸어서 뒤로가 TanStack Router의 이동을 따르는가 | 웹이 `router.history`로 처리하고 상태를 앱에 알린다 |
| 백그라운드 1분·10분·1시간 뒤 돌아와 변경이 보이기까지 얼마인가 | 웹이 `visibilitychange`에서 다시 붙는다 |
| 앱이 비운 안전 영역에 웹의 `env()` 여백이 겹치지 않는가. 키보드가 입력 칸을 가리지 않는가 | 한쪽만 비우게 나눈다 |
