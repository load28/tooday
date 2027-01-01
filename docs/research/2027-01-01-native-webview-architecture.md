# 기술조사: 네이티브 앱과 WebView의 엔터프라이즈 아키텍처

**배경**: [T411](../tasks/T411-native-webview-app-design.md)은 iOS·Android 앱이 `apps/web`을 WebView로 띄우는 뼈대를 정했다.
기능이 늘어도 견디려면 이벤트, 데이터, 인증, 네이티브 기능 호출의 규칙이 더 필요하다.

**목표**: 공식 문서, 표준, 기업이 직접 쓴 글에서 패턴을 찾고 tooday에 쓸 것을 고른다.
고른 것을 적용한 설계는 [native-bridge-design.md](../native-bridge-design.md)에 있다.

**읽는 법**: 절마다 출처를 적는다. 출처가 없는 판단은 "판단"이라고 밝힌다. 모두 2027-01-01에 읽었고, 기기로 잰 것은 없다.

## 결론

| 주제 | 기업에서 되풀이되는 패턴 | tooday의 선택 |
| --- | --- | --- |
| 구조 | 껍데기(탭, 이동)는 네이티브, 내용은 웹 | 탭바만 네이티브, 이동은 웹. 웹이 이미 SPA라서다 |
| 호출 | id로 답을 맞추는 요청/응답과, 답이 없는 이벤트를 나눈다 | JSON-RPC 2.0의 모양을 그대로 쓴다 |
| 호환 | 앱 버전이 아니라 기능이 있는지를 묻는다 | 연결할 때 `capabilities`를 받는다 |
| 데이터 | 데이터마다 주인을 하나로 정한다 | 업무는 BFF와 웹, 기기 상태는 앱. 앱에는 읽기 전용 사본만 |
| 인증 | 웹 쿠키만 쓰거나, 네이티브 토큰을 한 번 쓰는 표로 쿠키와 바꾼다 | 두 번째. 앱에서 로그인하고 한 번 쓰는 표로 웹 세션을 만든다 |
| 네이티브 기능 | 웹 표준으로 되면 웹 표준, 안 되는 것만 브리지 | 같다 |

---

## 1. 구조: 누가 화면과 이동을 갖는가

### 사례

| 회사 | 이동 | WebView | 눈여겨볼 점 |
| --- | --- | --- | --- |
| Shopify | 네이티브 | 미리 띄우고 다시 쓴다 | 미리 로그인해 둔 WebView로 P75 로딩이 6초에서 1.4초가 됐다 |
| 37signals (Hotwire Native) | 네이티브 | 화면끼리 하나를 나눠 쓴다. 이동 기록은 탭마다 있다 | 주소마다 화면을 여는 방법을 서버의 JSON으로 바꾼다 |
| Uber Eats | 네이티브 | 화면마다 하나 | 브라우저에서는 브리지할 상대가 없어 웹용 껍데기를 따로 둔다 |
| Microsoft Teams | 호스트 | 호스트가 캐시한다 | 남이 만든 웹을 담는 플랫폼이다 |
| 토스 (Apps in Toss) | 호스트가 상단 바를 가진다 | 확인하지 못함 | 남이 만든 미니앱을 담는 플랫폼이다 |
| 당근 (Stackflow) | 웹 | 하나 | WebView 안의 화면 쌓기와 전환을 웹이 한다 |

### 읽은 것

- **이동을 네이티브가 갖는 쪽이 더 많지만 전부는 아니다.** 당근의 Stackflow처럼 웹 안에서 쌓는 길도 있다.
- **네이티브 이동의 값은 WebView 관리다.** Shopify, Hotwire, Uber 모두 WebView 하나를 화면끼리 옮기거나, 미리 띄우거나, 여럿을 둔다.
- **미리 정한 네이티브 UI는 옛 앱에 전할 수 없다.** Shopify는 이 때문에 옛 버전이 새 기능을 못 쓰고 출시가 느려진다고 적는다.
- **WebView마다 로그인하면 느리다.** Shopify는 느린 까닭으로 WebView마다 일어나는 인증의 이동을 꼽는다.

**판단**: 위의 네이티브 이동은 화면마다 문서를 여는 웹에 맞는다. tooday는 문서 하나 안에서 움직이고 캐시와 SSE 연결도 그 문서에 있다.
그래서 WebView는 하나로 두고 탭바만 네이티브로 옮긴다. 나눌 만한 때는 성격이 다른 웹(결제, 고객센터)이 들어올 때다.

**출처:**
- [Enterprise] Shopify: [Mobile Bridge](https://shopify.engineering/mobilebridge-native-webviews)(2025), [Building Shopify Mobile](https://shopify.engineering/building-shopify-mobile-with-native-and-web-technology)(2017)
- [Enterprise] 37signals: [How it works](https://native.hotwired.dev/overview/how-it-works), [Path configuration](https://native.hotwired.dev/overview/path-configuration), [iOS tabs](https://native.hotwired.dev/ios/tabs)
- [Enterprise] Uber Eats: [QCon SF 발표](https://www.infoq.com/presentations/migration-mobile-application/)(2026 공개. Uber의 발표자이지만 InfoQ에 실린 글이다)
- [Official] Microsoft: [TeamsJS](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/using-teams-client-library), [앱 캐시](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/app-caching)
- [Enterprise] 토스: [Apps in Toss 문서](https://developers-apps-in-toss.toss.im/), 당근: [Stackflow](https://github.com/daangn/stackflow)

---

## 2. 브리지: 호출과 이벤트

### 전송 길 — 플랫폼이 권하는 것

| | iOS | Android |
| --- | --- | --- |
| 권하는 API | `WKScriptMessageHandler` | `addWebMessageListener`. 문서가 "Recommended"로 적는다 |
| 피할 것 | 주소 스킴으로 부르기 | `addJavascriptInterface`. 모든 프레임에 열리고 출처를 가리지 않는다 |
| 실을 수 있는 것 | 숫자, 문자열, 날짜, 배열, 사전, null | 문자열, ArrayBuffer |
| 앱이 먼저 말하기 | 된다 | 웹이 먼저 한 번 보내야 답할 길(`JavaScriptReplyProxy`)이 생긴다 |
| 도는 스레드 | 메인 | 메인. 무거운 일은 넘겨야 한다 |

메시지 크기의 상한은 두 플랫폼 문서 어디에도 없다. Android는 큰 버퍼가 저사양 기기의 메모리를 다 쓸 수 있다고만 적는다.

카카오페이는 주소 스킴으로 만든 첫 브리지에서 길이 제한, 답을 부른 쪽과 맞출 수 없는 문제, 빠른 연속 호출이 사라지는 문제를 겪었다. 두 번째 판은 호출마다 id를 붙였다.

### 메시지의 모양

조사한 브리지는 대부분 둘을 나눈다.

| | 요청 | 이벤트 |
| --- | --- | --- |
| 답 | 반드시 하나 | 없다 |
| 웹의 모양 | Promise | 듣기와 그만 듣기 |
| 예 | TeamsJS v2, Capacitor, Apps in Toss, metabridge의 `onQueried` | Ionic Portals의 pub/sub, metabridge의 `onSubscribed` |

- **JSON-RPC 2.0**이 이 둘을 표준의 모양으로 정한다. `id`가 있으면 요청이고 없으면 알림이다. 알림을 보낸 쪽은 오류를 알 수 없다고 못 박는다. 그래서 실패를 알아야 하는 것은 요청이어야 한다.
- **브리지는 기능이 아니라 능력 단위로 만든다.** Uber는 기능마다 브리지를 더하는 것을 피하라고 말한다. Android 문서는 메시지 종류마다 지키고 시험하고 호환을 지킬 곳이 는다고 적는다.

### 이벤트를 잃거나 두 번 받을 때

- MQTT 5.0의 말로 "많아야 한 번"은 잃을 수 있고 "적어도 한 번"은 겹칠 수 있다. CloudEvents는 `source`와 `id`가 같으면 같은 이벤트로 보게 한다.
- WebView의 프로세스가 죽으면 그 문서가 기다리던 호출과 듣기는 모두 사라진다.
- Android는 문서가 바뀐 뒤 앞 문서로 보낸 메시지를 조용히 버린다.

**판단**: 브리지는 한 기기 안의 길이라 네트워크처럼 메시지를 쌓고 확인받는 장치가 필요 없다. 대신 이벤트에 **지금의 상태 전부**를 싣는다. 하나를 잃어도 다음 것이 고친다. 다시 연결할 때도 지금 상태부터 보낸다.

**출처:**
- [Official] Android: [JavaScript bridge](https://developer.android.com/develop/ui/views/layout/webapps/native-api-access-jsbridge), [WebViewCompat](https://developer.android.com/reference/androidx/webkit/WebViewCompat), [JavaScriptReplyProxy](https://developer.android.com/reference/androidx/webkit/JavaScriptReplyProxy)
- [Official] Apple: [WKScriptMessage.body](https://developer.apple.com/documentation/webkit/wkscriptmessage/body), [프로세스 종료](https://developer.apple.com/documentation/webkit/wknavigationdelegate/webviewwebcontentprocessdidterminate(_:))
- [Standard] [JSON-RPC 2.0](https://www.jsonrpc.org/specification) 4, 4.1, 5.1절, [MQTT 5.0](https://docs.oasis-open.org/mqtt/mqtt/v5.0/mqtt-v5.0.html) 4.3절, [CloudEvents 1.0.2](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md)
- [Enterprise] 카카오페이: [iOS 웹뷰 리팩토링](https://speakerdeck.com/kakao/kakaopei-ios-webbyu-sogae-mic-ripaegtoring-iyagi)(2022), 당근: [metabridge](https://github.com/daangn/metabridge)
- [Official] [Capacitor 메서드 종류](https://capacitorjs.com/docs/plugins/method-types), [Ionic Portals](https://ionic.io/docs/portals/choosing-a-communication)

---

## 3. 호환: 늦게 바뀌는 앱과 바로 바뀌는 웹

웹은 배포하면 모두 새것이 되지만 앱은 여러 버전이 함께 산다. 기업이 푸는 법은 셋이다.

| 방법 | 쓰는 곳 | 약점 |
| --- | --- | --- |
| 기능이 있는지 묻기 | TeamsJS `isSupported()`, Hotwire `supportsComponent`, LSP `capabilities` | 연결할 때 주고받는 절차가 필요하다 |
| 앱 버전을 견주기 | Apps in Toss `isMinVersionSupported` | 웹이 버전마다의 기능을 외워야 한다 |
| 서버의 설정으로 바꾸기 | Hotwire Path configuration | 앱이 아는 것 안에서만 바뀐다 |

- **Microsoft는 호스트의 이름으로 기능을 짐작하지 말라고 적는다.** 그리고 호스트는 한 능력을 일부만 지원할 수 없다. 있거나 없거나다.
- **LSP는 없는 항목을 "지원하지 않음"으로 읽게 하고, 모르는 항목은 무시하게 한다.** 그래서 어느 쪽이 먼저 새것이 돼도 깨지지 않는다.
- **더하는 것은 안전하고 빼거나 뜻을 바꾸는 것은 위험하다.** Protocol Buffers의 규칙이다. 다만 열거형의 값을 더하면 모든 경우를 나열한 코드가 깨진다.
- **받는 쪽은 필요한 것만 읽는다**(Tolerant Reader).

### 세 언어의 타입 맞추기

- 타입까지 만들어 주는 공개 사례로는 당근의 metabridge를 찾았다. 스키마 파일 하나에서 TypeScript SDK와 Kotlin·Swift 뼈대를 만든다. 얼마나 쓰이는지는 적혀 있지 않다.
- Hotwire는 만들지 않는다. Swift `Decodable`과 Kotlin `@Serializable`을 손으로 쓴다.
- valibot에는 공식 JSON Schema 변환기(`@valibot/to-json-schema`)가 있고, quicktype이 JSON Schema로 Swift와 Kotlin을 만든다. 만든 코드가 모르는 값을 견디는지는 돌려 보지 않았다.

**출처:**
- [Official] Microsoft: [TeamsJS](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/using-teams-client-library)
- [Standard] [LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/) initialize, [Protocol Buffers: Updating a message type](https://protobuf.dev/programming-guides/proto3/#updating)
- [Best Practice] Martin Fowler: [Tolerant Reader](https://martinfowler.com/bliki/TolerantReader.html), [Consumer-Driven Contracts](https://martinfowler.com/articles/consumerDrivenContracts.html)
- [Enterprise] 37signals: [Bridge components](https://native.hotwired.dev/reference/bridge-components), 당근: [metabridge](https://github.com/daangn/metabridge)
- [Official] [valibot to-json-schema](https://github.com/open-circle/valibot/tree/main/packages/to-json-schema), [quicktype](https://github.com/glideapps/quicktype)

---

## 4. 데이터: 주인은 하나

- **Android의 구조 지침은 데이터마다 단일 진실 공급원을 두고 그 주인만 바꾸게 한다.** 상태는 한쪽으로, 이벤트는 반대쪽으로 흐른다.
- **Uber는 네이티브와 웹이 함께 쓰는 장바구니에서 이것이 깨지는 것을 겪었다.** 네이티브가 사본을 들고 있으면 "지금의 장바구니가 무엇인가"를 계속 따지게 된다. 상태를 서버로 옮기라는 것이 결론이다.
- **Ionic Portals는 처음 띄울 때 필요한 값만 앱이 넘긴다**(`getInitialContext`).

### 웹 저장소를 얼마나 믿을 수 있나

| 저장소 | 읽은 것 |
| --- | --- |
| 서버가 준 쿠키 | WebKit의 용량 정리 대상이 아니다 |
| IndexedDB, localStorage | 기본은 언제든 비워질 수 있다. 출처 하나가 통째로 지워진다 |
| `persist()` | 홈 화면 웹앱 같은 기준으로 허락한다. 보통 앱의 WebView도 받는지는 확인하지 못했다 |
| Service Worker (iOS) | App-Bound Domains를 켜야 돈다. WebKit 소스로 확인했다. 켜면 등록한 도메인 밖으로 이동할 수 없다 |

### 위젯과 확장

- iOS 확장은 앱과 저장 공간이 따로다. App Group으로 나눠야 한다. WebView의 쿠키는 읽을 수 없다.
- 자주 보는 위젯도 하루에 40~70번만 새로 그린다. 그래서 위젯은 실시간 화면이 아니라 사본을 보이는 곳이다.

**출처:**
- [Official] Android: [앱 아키텍처](https://developer.android.com/topic/architecture), [오프라인 우선](https://developer.android.com/topic/architecture/data-layer/offline-first)
- [Official] WebKit: [저장소 정책](https://webkit.org/blog/14403/updates-to-storage-policy/), [App-Bound Domains](https://webkit.org/blog/10882/app-bound-domains/)
- [Official] Apple: [위젯 새로 고침](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date)
- [Enterprise] Uber Eats: [QCon SF 발표](https://www.infoq.com/presentations/migration-mobile-application/), [Ionic Portals](https://ionic.io/docs/portals/for-web/portals-plugin)

---

## 5. 인증: 세션의 주인은 누구인가

### 세 가지 패턴

| | A. 웹 쿠키만 | B. 네이티브 토큰 → 쿠키 | C. 토큰을 브리지로 |
| --- | --- | --- | --- |
| 흐름 | 웹에서 로그인하고 WebView가 쿠키를 갖는다 | 앱이 로그인하고, 서버에서 쿠키로 바꿔 WebView에 심는다 | 웹이 앱에 토큰을 달라고 한다 |
| 쓰는 곳 | Hotwire의 웹 전용 방식 | Basecamp 3, Uber Eats, Auth0·Okta의 Native to Web SSO | Shopify App Bridge, Teams |
| 맞는 때 | 모든 요청을 웹이 보낸다 | 네이티브 화면도 API를 부른다 | 남의 웹을 담는다. 쿠키를 쓸 수 없다 |
| 위험 | 앱이 혼자서는 API를 부를 수 없다 | 로그인 전 단계가 하나 늘고 주인이 둘이 된다 | 토큰이 JS에 닿는다 |

- **C는 자사 웹에 쓸 까닭이 없다.** Shopify와 Teams가 쓰는 것은 iframe에 담긴 남의 앱이라 쿠키를 믿을 수 없어서다. Shopify의 토큰은 1분이면 끝나고 백엔드가 다시 바꾼다.
- **OWASP ASVS 5.0의 3.3.4는 HttpOnly인 세션 토큰을 `Set-Cookie`로만 넘기게 한다.** C는 물론, 앱이 쿠키를 만들어 심는 것도 이와 어긋난다.
- **B의 안전한 꼴은 한 번만 쓰는 표다.** Auth0의 표는 1분 동안 한 번만 쓸 수 있고, Okta의 표도 한 번만 쓸 수 있다. 세션 쿠키는 표를 받은 서버가 `Set-Cookie`로 준다.

**선택**: B다. 앱도 BFF를 직접 부를 수 있어야 위젯, 푸시 등록, 알림의 동작이 웹에 매이지 않고, 소셜 로그인이 생겨도 첫 단계만 바뀐다.
값은 네이티브 로그인 화면과 이어진 세션이다.

### 표준이 요구하는 것과 지금의 tooday

| 표준 | 내용 | 지금 |
| --- | --- | --- |
| RFC 8252 8.12 | OAuth 인가 요청을 앱 안의 WebView에서 하면 안 된다. 같은 회사의 앱이어도 그렇다 | OAuth가 없어 해당하지 않는다. 소셜 로그인을 넣는 순간 해당한다 |
| RFC 9700 2.2.2 | 공개 클라이언트의 리프레시 토큰은 묶거나 회전한다 | 회전과 재사용 탐지를 한다 |
| RFC 10017 6.1.3.2 | 쿠키는 `Secure`·`HttpOnly`(필수), `SameSite=Strict`·경로 `/`·`Domain` 없음(권장) | `SameSite`만 `Lax`다 |
| RFC 10017 7.1 | 같은 도메인의 자사 웹은 OAuth 대신 쿠키 세션으로 충분한 때가 많다 | 같다 |
| ASVS 5.0 7.4 | 로그아웃하면 서버에서 세션을 끝낸다 | 같다 |

- RFC 8252의 까닭(앱은 WebView의 입력과 쿠키를 볼 수 있다)은 비밀번호 로그인에도 통한다. 그래서 자사 웹만 열고, 디버깅을 끄고, 쿠키를 읽지 않는 것이 규칙이 된다.
- Google은 WebView에서 온 OAuth 요청을 `disallowed_useragent`로 막는다.
- OWASP MASTG의 TEST-0378은 WKWebView 안의 비밀번호 입력을 실패로 본다. 네이티브 화면에서 비밀번호를 받으면 걸리지 않는다.

### 함께 쓰는 것

- **생체 인증**은 쿠키 세션에서는 화면 잠금일 뿐이다. 자격 증명을 지키려면 Keychain이나 Keystore의 키로 묶인 것이 있어야 한다.
- **패스키**는 WebView에서도 된다. iOS는 `webcredentials` 도메인 연결, Android는 `setWebAuthenticationSupport`가 필요하다. Android는 서버가 받는 출처의 모양이 다르다.
- **앱 증명**(App Attest, Play Integrity)은 진짜 앱인지만 말한다. 사용자를 확인하지도, 웹의 XSS를 막지도 않는다.
- **푸시 토큰**은 계정에 묶는다. Apple은 켤 때마다 등록하고 기기에 토큰을 저장하지 말라고 적는다.

**출처:**
- [Standard] [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252) 8.12, [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700) 2.2.2, [RFC 10017](https://www.rfc-editor.org/rfc/rfc10017) 6.1, 7.1
- [Standard] OWASP ASVS 5.0 [V3](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x12-V3-Web-Frontend-Security.md), [V7](https://github.com/OWASP/ASVS/blob/master/5.0/en/0x16-V7-Session-Management.md), [MASVS-PLATFORM-2](https://mas.owasp.org/MASVS/controls/MASVS-PLATFORM-2/)
- [Enterprise] 37signals: [turbo-ios 인증](https://github.com/hotwired/turbo-ios/blob/main/Docs/Authentication.md), [Auth0](https://auth0.com/docs/authenticate/single-sign-on/native-to-web/configure-implement-native-to-web), [Okta](https://developer.okta.com/docs/guides/native-to-web-sso/main/), [Shopify 세션 토큰](https://shopify.dev/docs/apps/build/authentication-authorization/session-tokens)
- [Official] [Google OAuth 정책](https://developers.google.com/identity/protocols/oauth2/policies), [Android WebView 패스키](https://developer.android.com/identity/sign-in/credential-manager-webview), [Apple 패스키](https://developer.apple.com/documentation/authenticationservices/supporting-passkeys), [APNs 등록](https://developer.apple.com/documentation/usernotifications/registering-your-app-with-apns)

---

## 6. 네이티브 기능: 웹 표준이 먼저다

Android의 공식 지침은 "웹 플랫폼이 주지 않는 능력에만 브리지를 쓰라"다. 그래서 순서는 셋이다.

1. 웹 표준이 두 WebView에서 모두 되면 그대로 쓴다.
2. 웹 표준이 있지만 앱이 이어 줘야 하면 플랫폼의 콜백만 구현한다.
3. 둘 다 아니면 브리지를 만든다.

| 기능 | iOS WKWebView | Android WebView | 길 |
| --- | --- | --- | --- |
| 파일 고르기 | 그냥 된다 | `onShowFileChooser`를 구현해야 한다 | 2 |
| 카메라·마이크 | `requestMediaCapturePermissionFor` | `onPermissionRequest`. 없으면 거절된다 | 2 |
| `confirm`, `alert` | 구현하지 않으면 창이 뜨지 않고 `confirm`은 취소가 된다 | 기본 창이 있다 | 쓰지 않는다 |
| 공유 | 웹 표준이 된다* | 안 된다* | 3 |
| 진동 | 안 된다* | 된다* | 3 |
| 웹 푸시 | 안 된다* | 안 된다* | 3 |
| 캘린더에 더하기 | 시스템 편집 화면은 권한이 필요 없다 | 인텐트는 권한이 필요 없다 | 3 |

\* MDN의 호환 표로 확인했다. 플랫폼 회사의 문서는 아니다.

### 권한을 묻는 때

- iOS는 알림 권한을 한 번만 묻는다. Apple은 할 일 앱을 예로 들어 첫 할 일을 정한 뒤에 물으라고 적는다.
- Android 13부터 새로 설치한 앱의 알림은 꺼져 있다. 두 번 이상 거절하면 창이 더 뜨지 않는다.
- **미리 알리는 화면의 규칙이 서로 다르다.** Apple은 단추 하나만 두고 취소를 두지 말라 하고, Android는 늘 취소를 두라 한다. 그래서 웹에 같은 화면을 두면 한쪽은 어긴다.

**출처:**
- [Official] Android: [JavaScript bridge](https://developer.android.com/develop/ui/views/layout/webapps/native-api-access-jsbridge), [WebChromeClient](https://developer.android.com/reference/android/webkit/WebChromeClient), [알림 권한](https://developer.android.com/develop/ui/views/notifications/notification-permission), [권한 요청](https://developer.android.com/training/permissions/requesting), [캘린더](https://developer.android.com/guide/topics/providers/calendar-provider)
- [Official] Apple: [알림 권한](https://developer.apple.com/documentation/usernotifications/asking-permission-to-use-notifications), [HIG 개인정보](https://developer.apple.com/design/human-interface-guidelines/privacy), [EventKit](https://developer.apple.com/documentation/eventkit/accessing-the-event-store)
- [Official] WebKit: [WKUIDelegate.h](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/API/Cocoa/WKUIDelegate.h)
- [참고] [MDN browser-compat-data](https://github.com/mdn/browser-compat-data)

---

## 7. 운영: 성능, 관찰, 출시

| 주제 | 읽은 것 |
| --- | --- |
| 시작 속도 | Android는 `WebViewCompat.startUpWebView`로 WebView를 미리 준비하게 한다. Apple의 같은 지침은 찾지 못했다 |
| 프로세스 종료 | Android에서 `onRenderProcessGone`을 구현하지 않아 앱이 죽은 것은 Play Console의 오류 보고에 나오지 않는다. 앱이 따로 남겨야 한다 |
| WebView 버전 | Android는 OS와 따로 업데이트된다. 버전 대신 `WebViewFeature.isFeatureSupported`로 본다 |
| 테스트 | Espresso-Web과 XCUITest의 `webViews`. WebView Beta는 공개 4주 전의 버전을 준다 |
| 출시 | Apple은 7일에 걸쳐 1%에서 100%로 늘린다. Google은 비율을 손으로 올린다 |
| 코드 내려받기 | Google은 WebView의 JavaScript를 금지에서 뺀다. Apple 2.5.2는 기능을 바꾸는 코드의 내려받기를 막는다. 자사 웹 화면을 어떻게 보는지는 적혀 있지 않다 |
| 개인정보 신고 | 두 스토어 모두 자사 WebView가 모은 데이터를 신고하게 한다 |
| 로그 잇기 | 네이티브와 웹의 로그를 잇는 공식 지침은 찾지 못했다 |

**출처:**
- [Official] Android: [WebView 시작](https://developer.android.com/develop/ui/views/layout/webapps/optimize-webview-startup), [종료 처리](https://developer.android.com/develop/ui/views/layout/webapps/handle-termination), [WebView 테스트](https://developer.android.com/develop/ui/views/layout/webapps/webview-testing), [Espresso-Web](https://developer.android.com/training/testing/espresso/web)
- [Official] Apple: [단계적 출시](https://developer.apple.com/help/app-store-connect/update-your-app/release-a-version-update-in-phases), [심사 지침](https://developer.apple.com/app-store/review/guidelines/), [개인정보 신고](https://developer.apple.com/app-store/app-privacy-details/)
- [Official] Google Play: [단계적 출시](https://support.google.com/googleplay/android-developer/answer/6346149), [기기와 네트워크 남용](https://support.google.com/googleplay/android-developer/answer/9888379), [데이터 보안](https://support.google.com/googleplay/android-developer/answer/10787469)

---

## 확인하지 못한 것

- 우아한형제들의 기술 블로그와 당근의 Medium은 접근이 막혀 읽지 못했다. Slack, LinkedIn, Airbnb는 맞는 글을 찾지 못했다.
- 옛 앱을 얼마나 오래 지원하는지 밝힌 회사는 없었다.
- iOS WebView에서 7일 저장 상한이 자사 앱의 IndexedDB에도 걸리는지, `persist()`를 받는지.
- 2017~2018년에 보고된 WebKit의 쿠키 버그([185483](https://bugs.webkit.org/show_bug.cgi?id=185483), [180547](https://bugs.webkit.org/show_bug.cgi?id=180547))가 지금도 나는지.
- Shopify, Teams, Apps in Toss의 긴 문서는 일부만 읽었다.
