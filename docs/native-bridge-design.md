# 네이티브 앱과 WebView의 연동 상세 설계

> 상태: **설계 제안(미구현)**. 이벤트, 데이터, 인증, 네이티브 기능 호출을 다룬다.
> 앱의 뼈대는 [native-app-architecture.md](native-app-architecture.md), 근거가 된 조사는
> [research/2027-01-01-native-webview-architecture.md](research/2027-01-01-native-webview-architecture.md)에 있다.

## 원칙 다섯

1. **데이터마다 주인은 하나다.** 나머지는 읽기 전용 사본이거나 아예 갖지 않는다.
2. **웹 표준으로 되면 브리지를 만들지 않는다.**
3. **실패를 알아야 하면 요청, 몰라도 되면 이벤트다.**
4. **앱 버전이 아니라 기능이 있는지를 묻는다.**
5. **브리지로 세션 토큰과 표를 보내지 않는다.** XSS가 부를 수 있는 길이다.

## 1. 계층

```
웹  features ──▶ shared/native-features   화면이 쓰는 인터페이스(공유, 진동, 알림)
                      ▲ router.tsx가 구현을 넣는다
    app/native-bridge/connection          initialize 한 번, 앱 · 브라우저 · 알 수 없음
    app/native-bridge/protocol            요청과 답 맞추기, 시간 제한, 검증
    app/native-bridge/transport           iOS · Android · 없음(브라우저)
══════════════════════ 문자열(JSON) ══════════════════════
앱  Transport     보낸 프레임과 출처 확인, 문자열 주고받기
    Dispatcher    이름으로 처리기 찾기, 풀기, 오류 만들기
    Handler       기능 하나(공유, 알림, 캘린더)
    Service       플랫폼 API. 브리지를 모른다
```

- **화면은 브리지를 모른다.** `features`는 `app`을 가져올 수 없다(`web-app-only-from-assembly`). 통신을 포트로 받는 지금의 규칙([web-entities.md](conventions/web-entities.md))과 같다.
- **브라우저에서는 전송 계층이 "없음"이다.** 모든 기능이 없는 것으로 보이고 화면은 웹의 동작을 쓴다. 브라우저용 코드를 따로 두지 않는다.
- **앱 안인지는 전송 계층이 있는지와 `initialize`의 답 하나로 안다.** 서버는 모른다. 판단은 브라우저에서만 하고, 서버는 `/login`으로 보내는 판단을 하지 않는다(T292).
- **앱의 Handler는 서로 모른다.** 기능을 더할 때는 Handler 하나와 계약 하나만 는다.

웹의 파일(T423). `shared/native-features`는 아직 없다.

| 파일 | 맡는 것 |
| --- | --- |
| `apps/web/src/app/native-bridge/transport.ts` | `detectNativeTransport(window)`. iOS는 `webkit.messageHandlers.tooday.postMessage`로 보내고 window의 `tooday:native` 이벤트(`detail`이 문자열)로 받는다. Android는 `window.tooday`의 `postMessage`로 보내고 그 객체의 `message` 이벤트(`data`가 문자열)로 받는다. 둘 다 있으면 iOS다. window의 이름으로 잡히는 값([named access](https://html.spec.whatwg.org/multipage/nav-history-apis.html#named-access-on-the-window-object): `id`나 `name`을 가진 요소, `name`을 가진 프레임의 창)은 고르지 않는다. 값이 창(`value.window === value`)이면 거르고, 메서드가 함수인지 보며, 판별 중에 난 예외는 없음으로 본다. 그래서 어떤 페이지에서도 던지지 않는다 |
| `apps/web/src/app/native-bridge/protocol.ts` | `createNativeBridge(transport)`의 `call`과 `notify`. id는 UUID다. 답은 봉투와 메서드의 `result` 스키마로 거르고, 맞지 않으면 `NativeProtocolError`, `error` 답은 `NativeCallError(code)`, 시간이 지나면 `NativeTimeoutError`다. 모르는 id와 JSON이 아닌 글은 버린다. `close()`는 듣기를 떼고 기다리던 요청과 그 뒤의 요청을 `NativeClosedError`로 거절한다 |
| `apps/web/src/app/native-bridge/connection.ts` | `startNativeConnection(transport)`. 전송 계층이 없으면 보내지 않고 `browser`다. 있으면 `initialize`를 한 번 보내고, 맞는 답이면 `app`(아는 능력만 남긴다), 프로토콜이 다르거나 오류나 시간 초과면 브리지를 닫고 `unknown`이다 |
| `apps/web/src/router.tsx` | `getRouter()`가 브라우저에서만 연결을 시작해 `RouterAppContext.nativeConnection`으로 넘긴다. 서버에서는 `browser`다. 아직 기다리는 곳은 없다 |

## 2. 프로토콜

[JSON-RPC 2.0](https://www.jsonrpc.org/specification)을 그대로 쓴다. 새 규칙을 만들지 않고, 두 플랫폼이 같은 문자열을 주고받는다.

```json
{ "jsonrpc": "2.0", "id": "7f3c…", "method": "share.open", "params": { "text": "회의 준비" } }
{ "jsonrpc": "2.0", "id": "7f3c…", "result": {} }
{ "jsonrpc": "2.0", "id": "7f3c…", "error": { "code": 2, "message": "denied" } }
{ "jsonrpc": "2.0", "method": "tab.selected", "params": { "tab": "projects" } }
```

| 종류 | 구별 | 보내는 쪽 |
| --- | --- | --- |
| 요청 | `id`와 `method`가 있다 | 웹만 |
| 답 | `id`와 `result` 또는 `error` | 앱만 |
| 이벤트 | `method`만 있다(JSON-RPC의 알림) | 양쪽 |

**앱은 웹에 요청하지 않는다.** 웹은 언제든 멈추거나 사라질 수 있어, 앱이 웹의 답을 기다리면 함께 멈춘다.

iOS에는 답을 Promise로 돌려주는 `WKScriptMessageHandlerWithReply`도 있다. Android에는 같은 것이 없고 오류로 문자열 하나만 줄 수 있어 쓰지 않는다.

### 계약

`packages/shared/src/native-bridge.ts` 한 곳에 둔다. 아래는 실제로 타입체크한 꼴이다.

```ts
const none = v.object({});

export const nativeMethods = {
  initialize: {
    params: v.object({ protocol: v.number() }),
    result: v.object({
      protocol: v.number(),
      capabilities: nativeCapabilitiesSchema,
      tabBarHeight: v.optional(v.number()),
      openPath: v.optional(v.string()),
    }),
  },
  'share.open': { params: v.object({ text: v.string(), url: v.optional(v.string()) }), result: none },
} satisfies Record<string, { params: v.GenericSchema; result: v.GenericSchema }>;

export type NativeMethod = keyof typeof nativeMethods;
export type NativeParams<M extends NativeMethod> = v.InferInput<(typeof nativeMethods)[M]['params']>;
export type NativeResult<M extends NativeMethod> = v.InferOutput<(typeof nativeMethods)[M]['result']>;

export interface NativeBridge {
  call<M extends NativeMethod>(method: M, params: NativeParams<M>): Promise<NativeResult<M>>;
}
```

없는 이름이나 빠진 값은 컴파일되지 않는다. 앱이 준 답은 런타임에 스키마로 다시 검사한다.

### 연결하기

```
앱                                  웹
 │ 브리지를 달고 첫 문서를 연다 ─────▶ │
 │                                   │ 클라이언트 코드가 뜨자마자 initialize를 보낸다
 │ ◀──────────── initialize 요청 ─── │
 │ ─ capabilities, tabBarHeight ───▶ │
 │ ◀──────────────── initialized ─── │  하이드레이션 뒤에 보낸다. 여기부터 앱도 이벤트를 보낸다
 │ ◀──────────── chrome.changed ──── │  지금 상태를 한 번 보낸다
 │ 시작 화면을 걷고 탭바를 보인다       │
```

- **웹이 먼저 말한다.** Android는 웹이 먼저 보내야 앱이 답할 길이 생긴다.
- **새 `initialize`가 오면 앱은 앞 문서의 것을 모두 버린다.** 다시 읽기와 프로세스 종료가 모두 이 길로 복구된다.
- **요청의 `id`는 무작위 UUID다.** 앞 문서가 부른 답이 새 문서에 늦게 와도 맞는 `id`가 없어 버려진다.
- **10초 안에 `initialize`가 없으면** 앱은 오류 화면과 "다시 시도"를 보인다. 10초는 시작값이고 0단계에서 잰다.
- **전송 계층이 있는데 `initialize`의 답을 받지 못하면** 웹은 앱 밖이 아니라 "알 수 없음"으로 보고 다시 시도 화면을 보인다. `/login`으로 가지 않는다.

### 오류와 시간 제한

| 코드 | 이름 | 웹이 할 일 |
| --- | --- | --- |
| -32601 | 메서드 없음 | 기능이 없는 것으로 본다 |
| -32602 | 잘못된 값 | 코드의 오류다. 로그에 남긴다 |
| -32603 | 앱 내부 오류 | 실패를 알린다 |
| 1 | `unavailable` | 이 기기에서 지금 쓸 수 없다 |
| 2 | `denied` | 권한이 없다. 설정으로 가는 길을 보인다 |
| 3 | `busy` | 같은 창이 이미 떠 있다 |

- 사용자가 취소한 것은 오류가 아니다.
- 창을 띄우지 않는 요청은 5초를 기다린다. `session.renew`만 15초다. 창을 띄우는 요청은 사용자가 답할 때까지 기다린다.
- **시간이 지났다고 실패한 것은 아니다.** 앱은 이미 했을 수 있다. 그래서 상태를 바꾸는 요청은 여러 번 해도 결과가 같게 만든다. `reminders.replace`가 "더하기"가 아니라 "통째로 바꾸기"인 까닭이다.
- `message`에는 이름만 싣는다. 값과 사용자 정보는 넣지 않는다([CLAUDE.md](../CLAUDE.md)의 오류 규칙).

### 앱의 입구

iOS는 `native/ios/TooDay/Bridge/`에 있다([T424](tasks/T424-ios-web-shell-bridge.md)).

| 자리 | 하는 일 |
| --- | --- |
| `WebShell/WebShell.swift` | 설정, 처리기 등록, WKWebView, 링크 결정을 `init`에서 한꺼번에 만든다. 첫 문서는 `start()`가 연다. 처리기가 첫 load보다 먼저 달린다 |
| `Bridge/WebViewTransport.swift` | `frameInfo.isMainFrame`, 보낸 문서의 출처(`securityOrigin`)가 웹 출처와 같은지, 본문이 문자열인지 본다. 답은 지금 문서가 웹 출처일 때만 `callAsyncJavaScript`의 `arguments`로 `tooday:native` 이벤트에 실어 보낸다. WebView는 약하게 갖는다 |
| `Bridge/Dispatcher.swift` | UTF-8로 65,536바이트를 넘거나, JSON이 아니거나, `jsonrpc`가 `"2.0"`이 아니거나, `id`가 없거나 문자열이 아니면 답하지 않는다. 모르는 메서드는 -32601, 풀지 못한 params는 -32602, 처리기가 던진 오류 코드는 그 코드, 그 밖은 -32603이다. 처리기 이름이 겹치거나 `initialize`이면 만들 때 그 이름을 알리며 멈춘다 |
| `Bridge/BridgeMessage.swift` | 답은 `result`와 `error` 중 하나만 싣고 null 칸을 두지 않는다. 오류 코드 열거형은 모르는 값 자리를 둔다 |

- `initialize`의 답은 `{ protocol: 1, capabilities }`이고, `capabilities`는 `WebShell`에 넘긴 처리기의 이름이다. 지금은 처리기가 없어 `[]`이다.
- 테스트는 [예시 JSON](../packages/shared/src/native-bridge.examples.json)의 모든 요청에 답을 맞춰 보고, 실제 WKWebView로 프레임, 출처, 크기, 늦은 답을 본다.

Android:

```kotlin
WebViewCompat.addWebMessageListener(webView, "tooday", setOf(webOrigin.bridgeRule)) { _, message, _, isMainFrame, reply ->
  if (!isMainFrame || message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
  val text = message.data ?: return@addWebMessageListener
  dispatcher.receive(text) { answer -> main.post { reply.postMessage(answer) } }
}
```

Android는 `native/android/app/src/main/java/com/example/tooday/bridge/Dispatcher.kt`와 `webshell/WebShell.kt`에 있다([T453](tasks/T453-android-bridge.md)). 규칙은 iOS `Dispatcher`와 같다. 콜백은 메인 스레드에서 돌므로 파일과 네트워크 일은 처리기가 다른 스레드로 넘기고 나중에 답한다. `reply.postMessage`는 메인 스레드에서만 부를 수 있어 답은 메인 스레드로 옮겨 보낸다. 한 요청에 답은 한 번뿐이고, 여러 스레드가 함께 답해도 지킨다.

iOS의 `messageHandlers`와 `callAsyncJavaScript`는 웹과 같은 CSP 아래에서 시뮬레이터로 돌려 보았다. 넘긴 문자열은 그대로 도착했다([T415](tasks/T415-ios-stage-zero-measurements.md)).
Android의 리스너와 `reply`는 웹과 같은 CSP 아래에서 에뮬레이터로 돌려 보았다. 앞 문서의 `reply`로 보낸 것은 오류 없이 버려졌다([T420](tasks/T420-android-stage-zero-measurements.md)).

## 3. 이벤트

### 목록

| 이벤트 | 방향 | 싣는 것 | 종류 |
| --- | --- | --- | --- |
| `initialized` | 웹 → 앱 | 없음 | 연결 |
| `chrome.changed` | 웹 → 앱 | `tab`, `sheetOpen`, `canGoBack` | 상태 |
| `cookies.changed` | 웹 → 앱 | 없음 | 동작 |
| `haptics.play` | 웹 → 앱 | `style` | 동작 |
| `tab.selected` | 앱 → 웹 | `tab` | 동작 |
| `back.pressed` | 앱 → 웹(Android만) | 없음 | 동작 |
| `path.opened` | 앱 → 웹 | `path` | 동작 |
| `layout.changed` | 앱 → 웹 | `tabBarHeight` | 상태 |

### 규칙

- **상태 이벤트는 바뀐 것이 아니라 지금의 전부를 싣는다.** 하나를 잃거나 두 번 받아도 마지막 것이 맞다.
- **동작 이벤트는 사용자가 방금 한 일이다.** 잃으면 사용자가 다시 누른다. 쌓아 두었다 나중에 보내지 않는다.
- **예외는 `path.opened` 하나다.** 알림이나 링크로 연 경로는 잃으면 안 된다. 연결 전에 온 것은 마지막 하나만 기억했다가 `initialize`의 답에 `openPath`로 싣는다. `initialize`는 하이드레이션 전에 보내므로 웹이 `openPath`로 옮기는 것은 하이드레이션 뒤(`initialized`를 보낼 때)에 한다.
- **업무 변경은 브리지 이벤트로 만들지 않는다.** 이미 SSE 신호와 커서가 한다.
- **앱이 뒤로 갔다 온 것도 만들지 않는다.** 웹 표준인 `visibilitychange`를 쓴다. 두 플랫폼 모두 홈으로 나갔다 올 때 왔다(iOS 시뮬레이터 [T415](tasks/T415-ios-stage-zero-measurements.md), Android 에뮬레이터 [T420](tasks/T420-android-stage-zero-measurements.md)). iOS에서 앱 전환기만 열었다 닫을 때는 오지 않았다.
- 모르는 이벤트는 버린다.
- 2단계의 탭 이름(`APP_TABS`), 탭 구성 버전(`NATIVE_TABS_VERSION`), 이벤트의 `params`는 `packages/shared/src/native-bridge.ts`에 있다. `tabBarHeight`는 0 이상의 유한한 CSS 픽셀이다.
  첫 값은 `initialize`의 답에, 바뀐 값은 `layout.changed`에 싣는다. 1단계 앱은 탭바가 없어 싣지 않으므로 `initialize`의 것은 없어도 되는 칸이다([T474](tasks/T474-bridge-chrome-contract.md)).

## 4. 데이터

### 누가 주인인가

| 데이터 | 주인 | 다른 쪽 |
| --- | --- | --- |
| 업무, 프로젝트 | BFF(PostgreSQL) | 웹의 TanStack DB가 사본을 갖는다. 앱은 갖지 않는다 |
| 지금 탭과 화면 | 웹의 주소 | 앱은 받은 것을 보인다 |
| 로그인한 계정 | BFF의 앱 세션 | 앱이 로그인하며 안다. 웹 세션은 늘 같은 계정이다 |
| 알림 권한, 기기 기능 | 앱(운영체제) | 웹은 필요할 때 묻고 저장하지 않는다 |
| 예약한 알림 | 웹이 보낸 마지막 목록 | 앱은 그 목록을 그대로 예약한다 |

**앱은 업무를 고치지 않는다.** 알림에서 "완료"를 누르는 기능이 생겨도 앱이 사본을 고치지 않고 앱 세션으로 BFF를 부른다.
Uber가 겪은 "지금의 장바구니가 무엇인가"라는 문제를 여기서 막는다.

### 앱에 사본이 필요할 때

예약 알림과 위젯은 웹이 떠 있지 않아도 업무를 알아야 한다. 이때만 웹이 사본을 만들어 넘긴다.
위젯이 더 새로운 값을 원하면 앱 세션으로 BFF에서 읽어 같은 자리를 바꾼다.

```
BFF ──▶ 웹의 업무 캐시 ──(필요한 필드만)──▶ 앱의 저장소 ──▶ 예약 알림 · 위젯
                          한 방향. 웹으로 되돌아오지 않는다
```

- **통째로 바꾼다.** 조금씩 더하고 빼지 않는다.
- **계정 표시(`accountTag`)를 함께 적는다.** 로그인한 계정과 다르면 앱이 버린다.
- **작게 만든다.** 제목, 날짜, 시각, id뿐이다.
- **로그아웃하면 지운다.** 앱 세션이 끝난 것을 알면 사본, 예약 알림, 배지를 모두 지운다.
- 앱의 저장소에만 둔다. iOS 위젯이 생기면 App Group으로 옮긴다.

### 하지 않는 것

- **업무를 IndexedDB에 두지 않는다.** WebView의 저장소는 통째로 비워질 수 있고, 지금의 웹도 오프라인을 지원하지 않는다. 오프라인이 필요해지면 따로 설계한다.
- **Service Worker를 쓰지 않는다.** iOS에서는 App-Bound Domains를 켜야 돈다.

## 5. 인증

**앱에서 로그인하고, 한 번만 쓰는 표로 WebView에 웹 세션을 만든다.** Basecamp와 Uber Eats가 쓰고 Auth0와 Okta가 제품으로 파는 패턴이다.

```
앱(네이티브 화면)            BFF                        WebView
 │ 로그인(X-Client: native) ─▶│
 │◀── 앱 세션의 토큰 ──────── │   Keychain · Keystore에 둔다
 │ 표 받기(Bearer) ─────────▶│
 │◀── 표(60초, 한 번) ─────── │
 │ 숨은 WebView가 표를 헤더에 싣고 연다 ─────────────────▶│
 │                           │◀── GET /auth/web-session ─│
 │                           │── Set-Cookie(웹 세션) ───▶│   쿠키 저장소를 나눠 쓴다
 │ 숨은 WebView를 버리고, 본 WebView로 웹을 연다 ─────────▶│
```

### 세션은 둘이고 서로 이어져 있다

| | 앱 세션 | 웹 세션 |
| --- | --- | --- |
| 만드는 때 | 네이티브 로그인 | 표를 낼 때 |
| 사는 곳 | 앱의 보안 저장소 | WebView의 httpOnly 쿠키 |
| 갱신 | 앱이 한다 | 웹이 지금처럼 한다 |
| 쓰는 곳 | 표 받기, 위젯, 푸시 등록 | 화면의 모든 요청 |

- **리프레시 토큰은 나눠 쓰지 않는다.** 하나를 둘이 돌리면 늦은 쪽이 옛 토큰을 내고, BFF는 재사용으로 보고 세션을 끝낸다.
- **웹 세션은 앱 세션에 딸린다.** 어느 쪽에서 로그아웃해도 둘 다 끝난다. 앱 세션이 끝났으면 웹 세션의 갱신도 거절한다. Auth0의 Cascade Revocation과 같다.
- **웹 세션의 재사용이 탐지되면 웹 세션만 끝낸다.** 앱이 새로 만들어 주므로 사용자는 로그인하지 않는다. 앱 세션의 재사용이면 둘 다 끝낸다.
- **웹 세션은 앱 세션의 시작 시각과 90일 상한을 물려받는다.** 표를 새로 받아 상한을 늘리거나, 비밀번호 변경 전의 표로 살아남을 수 없다.
- 앱 세션 하나에 웹 세션은 하나다. 새로 만들면 앞의 것을 끝낸다.

### 표

| 항목 | 값 | 까닭 |
| --- | --- | --- |
| 내용 | 무작위 256비트 | 사용자 정보가 없다. 저장소에는 해시만 둔다 |
| 수명 | 60초 | Auth0와 같다. Okta의 예시는 300초다 |
| 쓰는 횟수 | 한 번 | 읽기와 지우기를 한 명령으로 한다(Redis `GETDEL`, SQL `DELETE … RETURNING`) |
| 받는 자격 | `X-Client: native`와 앱 세션의 Bearer | 쿠키와 웹 세션의 토큰으로는 받을 수 없다 |
| 내는 곳 | 요청 헤더 `X-Web-Ticket` | 주소, 기록, 웹의 JS에 남지 않는다 |

- **표는 웹의 JS에 닿지 않는다.** 닿으면 XSS가 표를 밖으로 보내 공격자의 기기에서 세션을 만들 수 있다. 앱이 WebView의 주소 열기에 헤더로 싣는다.
  iOS는 `load(URLRequest)`, Android는 [`loadUrl(url, headers)`](https://developer.android.com/reference/android/webkit/WebView#loadUrl(java.lang.String,%20java.util.Map%3Cjava.lang.String,%20java.lang.String%3E))다. Basecamp도 `URLRequest`의 헤더로 한다.
- **남의 사이트는 이 요청을 흉내 낼 수 없다.** 링크와 폼에는 헤더를 붙일 수 없고, 스크립트는 CORS 사전 요청에서 막힌다. `X-Web-Ticket`은 `allowHeaders`에 넣지 않는다. 그래서 공격자의 계정으로 로그인시키는 로그인 CSRF도 막힌다.
- **IP에 묶지 않는다.** Auth0는 고를 수 있게 하지만, 휴대전화는 Wi-Fi와 이동통신을 오가며 IP가 바뀐다. 이것은 판단이다.
- 답은 빈 200과 `Cache-Control: no-store`다. 표가 없거나 틀리면 401이고 쿠키를 건드리지 않는다.
- **iOS의 `didFinish`는 성공을 뜻하지 않는다.** 빈 401에도 불린다. 상태 코드는 `decidePolicyFor navigationResponse`에서 읽는다([T415](tasks/T415-ios-stage-zero-measurements.md)).
- **Android의 `onPageFinished`는 성공을 뜻하지 않는다.** 빈 401과 막은 리다이렉트에도 불린다. 그 앞에 `shouldOverrideUrlLoading`과 주 프레임(`isForMainFrame`)의 `onReceivedHttpError`, `onReceivedError`가 한 번도 불리지 않았을 때만 성공으로 본다. 오류 콜백은 `/favicon.ico` 같은 하위 요청에도 불린다.
  리다이렉트는 오류 콜백으로 오지 않고, 막아도 끝난 주소가 목적지로 나와 주소로는 가릴 수 없다([T420](tasks/T420-android-stage-zero-measurements.md)).
- **BFF는 이 요청에서 표만 본다.** 앞 웹 세션의 쿠키가 함께 실려 오지만 자격으로 쓰지 않는다. `Origin`도 요구하지 않는다(iOS에서는 오지 않았다).

**저장소 규칙의 예외가 하나 필요하다.** [CLAUDE.md](../CLAUDE.md)는 부작용을 tRPC mutation으로만 두게 한다. 이 주소는 GET인데 세션을 만든다.
GET이 CSRF 검사를 받지 않아 생긴 규칙이고, 여기서는 헤더가 그 검사를 대신한다. Android는 헤더를 GET에만 붙일 수 있어 피할 수 없다. [T430](tasks/T430-web-session-endpoint.md)이 CLAUDE.md에 이 주소 하나를 예외로 적었다.

### 흐름

| 때 | 하는 일 |
| --- | --- |
| 처음 로그인 | 로그인 → 표 → 숨은 WebView → 본 WebView로 웹을 새로 연다 |
| 앱을 다시 켤 때 | 앱 세션이 있으면 바로 웹을 연다. 웹 쿠키가 살아 있어 표가 필요 없다. 앱 세션은 옆에서 갱신한다 |
| 웹 세션이 끝났을 때 | 웹이 `session.renew`를 부른다. 아래를 본다 |
| 로그아웃, 모든 기기에서 로그아웃 | 웹 설정이 지금처럼 BFF를 부른다 → 웹이 `session.end`로 앱에 알린다 → 앱이 자기 리프레시 토큰으로 폐기를 청하고 토큰·사본·예약 알림을 지운 뒤 `ended`로 답한다 → 네이티브 로그인 화면 |
| 비밀번호 변경, 계정 삭제 | 웹 설정이 `account.open`으로 네이티브 화면을 연다. 변경하면 앱이 새 토큰을 받고 표로 웹 세션을 다시 만든다 |

**`session.renew` 하나가 끝난 세션을 모두 다룬다.**

```
웹: 세션이 없거나 끝남 ──session.renew──▶ 앱: 앱 세션으로 표를 받는다
                                           ├ 됐다        → 숨은 WebView → { status: 'renewed' }    → 웹이 처음 요청을 다시 보낸다
                                           ├ 401         → 토큰·사본·예약 알림을 지운다
                                           │               → { status: 'signed-out' }               → 네이티브 로그인 화면
                                           └ 연결 실패    → 오류 unavailable                        → 지금의 5xx처럼 "알 수 없다"로 둔다
```

- **웹은 로그아웃을 `session.end`로 알린다.** 웹 세션이 먼저 끝난 상태에서 웹이 BFF 로그아웃을 부르면, 웹이 낸 토큰의 세션을 찾지 못해 폐기가 앱 세션까지 닿지 않는다. 그래도 로그아웃은 성공하므로, 알리지 않으면 `session.renew`가 웹 세션을 되살린다([T428](tasks/T428-session-end-contract.md)).
  XSS가 거짓으로 부르면 앱이 로그아웃된다. 잃는 것은 가용성이다. XSS는 지금도 웹 쿠키로 `auth.logout`을 불러 연쇄 폐기로 두 세션을 끝낼 수 있어 새로 열리는 길은 없다.
  앱은 폐기 요청이 실패해도 토큰을 지우고 `ended`로 답한다. 능력으로 알리는 요청이라 옛 앱에는 부르지 않는다.
  `session.renew`를 알리는 앱은 `session.end`도 함께 알린다(둘 중 하나만 있으면 웹 세션이 되살아난다).
  웹이 5초 안에 답을 받도록 앱은 토큰과 사본을 먼저 지운 뒤 폐기 요청은 답을 기다리지 않고 보낸다. 웹은 시간 초과를 받아도
  로그아웃 화면으로 옮긴다. 앱 세션의 폐기는 앱이 다음에 켜질 때 남은 토큰이 없으니 다시 일어나지 않는다.
- 본 WebView는 그대로라 쓰던 글이 남는다. 숨은 WebView를 쓰는 까닭이다.
- 웹에서 붙일 자리는 세션을 다시 잇는 함수 하나다. `router.tsx`가 만들고, 갱신이 401일 때(`refresh-session.ts`), 사용자가 없을 때(`_app`과 `/`의 `beforeLoad`), 세션을 잃었을 때와 로그아웃한 뒤의 이동이 이것을 부른다. 쿠키가 없으면 사용자 확인이 401이 아니라 "없음"이라 갱신을 거치지 않기 때문이다.
- 앱은 동시에 온 것을 하나로 묶는다. 방금 만든 웹 세션이 1분 안에 또 끝나면 다시 만들지 않고 오류를 보인다.
- 웹은 `capabilities`에 `session.renew`가 있으면 `/login`과 `/signup`으로 옮기지 않고 그 자리에서 `session.renew`를 부른다. 탭바의 표시(`TooDayTabs`)로 앱 안인지 판단하지 않는다.

### 네이티브 화면 넷

로그인, 가입, 비밀번호 변경, 계정 삭제다. 비밀번호는 모두 네이티브에서만 넣는다.

- **BFF의 지금 API를 그대로 부른다.** `auth.login`, `signup`, `changePassword`는 `X-Client: native`이면 토큰을 본문으로 준다. 한도와 비밀번호 규칙도 같다.
- 응답에는 `Set-Cookie`도 실린다. 앱의 HTTP 클라이언트는 쿠키를 저장하지 않게 한다(iOS는 [`httpCookieStorage = nil`](https://developer.apple.com/documentation/foundation/urlsessionconfiguration/httpcookiestorage)).
- 화면과 오류 문구를 두 번 더 만드는 값이 든다. 브라우저의 화면도 그대로 남는다.
- OAuth의 비밀번호 그랜트가 아니다. [RFC 9700 2.4](https://www.rfc-editor.org/rfc/rfc9700#section-2.4)가 금지하는 것은 OAuth 클라이언트가 비밀번호를 받아 토큰과 바꾸는 것이다. 여기에는 OAuth 서버가 없다.

### 앱이 토큰을 지키는 법

- iOS는 Keychain의 [`AfterFirstUnlockThisDeviceOnly`](https://developer.apple.com/documentation/security/ksecattraccessibleafterfirstunlockthisdeviceonly)에 둔다. 백그라운드에서 읽을 수 있고 다른 기기로 옮겨 가지 않는다. 만들었다([T436](tasks/T436-ios-token-vault.md)).
- Android는 [Keystore](https://developer.android.com/privacy-and-security/keystore)의 키로 암호화해 앱 저장소에 두고 백업에서 뺀다. `EncryptedSharedPreferences`는 쓰지 않는다. [사용 중단됐다](https://developer.android.com/reference/androidx/security/crypto/EncryptedSharedPreferences). 만들었다([T446](tasks/T446-android-token-vault.md)).
- 갱신은 한 번에 하나만 보낸다. 갱신 키를 먼저 적고 보내는 [인증 문서의 규칙](authentication-architecture.md#갱신-키--답을-잃은-갱신의-재시도-t267)을 따른다.
- 앞으로 나올 때마다 액세스 토큰이 끝났으면 갱신한다. 하지 않으면 웹만 쓰는 동안 앱 세션이 14일 뒤에 끝난다.
- iOS에서 앱을 지웠다 다시 깔아도 Keychain이 남을 수 있다(시뮬레이터에서는 남았다, [T415](tasks/T415-ios-stage-zero-measurements.md)). `UserDefaults`는 비워지므로 거기에 표시가 없으면 처음 켠 것으로 보고 Keychain을 비운다.

### BFF에서 바꿀 것

| 곳 | 내용 |
| --- | --- |
| 세션 저장소(Redis, SQL, 메모리) | 웹 세션이 딸린 앱 세션의 id를 적는다. 폐기는 둘 다 끝내고, 갱신은 앱 세션이 살아 있는지 본다. SQL은 비어 있을 수 있는 열을 더하므로 [배포 중에도 호환된다](conventions/db-migrations.md) |
| 표 저장소 | 새 포트(`WebTicketStore`) 하나와 어댑터 셋(Redis, SQL, 메모리). 표는 해시로만 두고 한 번 쓰면 지운다. SQL은 새 표 `web_tickets`를 더하므로 배포 중에도 호환된다. 만들었고([T422](tasks/T422-web-ticket-store.md)) [T429](tasks/T429-issue-web-ticket.md)가 앱 조립에 이었다 |
| `auth.issueWebTicket` | 새 mutation. 앱이 Bearer로 보낸 앱 세션만 받고, 사용자별 한도를 건다. `BFF_WEB_TICKETS_ENABLED`로 켠다. 만들었다([T429](tasks/T429-issue-web-ticket.md)) |
| `GET /auth/web-session` | 새 주소. IP별 한도와 보안 이벤트를 남긴다. 표 값은 로그에 남기지 않는다. 만들었다([T430](tasks/T430-web-session-endpoint.md)) |

- 표를 낼 때 앱 세션이 살아 있는지와 `sessions_valid_after`를 확인하고, 웹 세션을 만든 **뒤에 한 번 더** 확인한다. 그 사이 비밀번호가 바뀌었으면 만든 것을 끝낸다. `issueVerifiedSession`이 지금 하는 것과 같다.
- 브라우저의 로그인은 바뀌지 않는다. 딸린 앱 세션이 없는 세션은 지금 규칙 그대로다.

### 나중에 붙는 것

| 생긴 일 | 할 일 |
| --- | --- |
| 소셜 로그인, 사내 SSO | 시스템 브라우저(`ASWebAuthenticationSession`, Auth Tab)와 PKCE로 한다. 앱 세션을 만드는 첫 단계만 바뀌고 표부터는 같다 |
| 패스키 | 네이티브 로그인 화면에 더한다. WebView의 패스키 설정은 필요 없다 |
| 앱 증명(App Attest, Play Integrity) | 로그인과 표 받기에 더한다. 사용자 확인을 대신하지는 않는다 |

**웹의 세션을 앱의 토큰으로 바꾸는 길은 만들지 않는다.** 웹에 XSS가 생기면 공격자가 그 길로 토큰을 꺼낼 수 있다.

**출처:**
- [Official] [Auth0 Native to Web SSO](https://auth0.com/docs/authenticate/single-sign-on/native-to-web/configure-implement-native-to-web)(표의 수명과 횟수, 연쇄 폐기), [Okta Native to Web SSO](https://developer.okta.com/docs/guides/native-to-web-sso/main/)
- [Enterprise] 37signals: [turbo-ios 인증](https://github.com/hotwired/turbo-ios/blob/main/Docs/Authentication.md)(숨은 WebView와 헤더), Uber Eats: [QCon SF 발표](https://www.infoq.com/presentations/migration-mobile-application/)(토큰을 쿠키로 바꾸는 네이티브 엔드포인트)
- [Standard] [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700) 2.2.2, 2.4, [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252) 8.12, [OWASP CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)(커스텀 헤더), OWASP ASVS 5.0 3.3.4

## 6. 네이티브 기능

### 부르는 길

```tsx
const share = useNativeFeature('share');
return share ? <Button onClick={() => share.open({ text: task.title })}>{t.common.share}</Button> : null;
```

- 기능이 없으면 `null`이라, 화면은 없을 때를 다루지 않고는 컴파일되지 않는다.
- 서버가 그릴 때와 연결 전에는 늘 `null`이다(`useSyncExternalStore`의 서버 값). `_app`의 `beforeLoad`는 연결을 기다리므로, 서버가 그리지 않은 화면은 처음부터 능력에 맞게 그린다.
- 웹 표준으로 대신할 수 있으면 브라우저 구현을 넣는다. 공유는 `navigator.share`가 그렇다.
- **`account.open`은 사람이 화면에 머무는 만큼 기다린다.** 시간 제한이 없다. 앱이 알리지 않았거나 앱과 이어졌는지 모르면 웹 시트를 그대로 연다.
  답을 기다리는 동안 웹은 두 버튼을 막는다. 비밀번호를 바꾸면 앱이 새 토큰으로 웹 세션을 다시 만든 뒤 `completed`로 답하고, 웹은 바꿨다는 안내만 보인다.
  계정을 지우면 앱이 토큰을 지우고 로그인 화면으로 가며, 웹은 세션과 사용자 데이터를 비운다. 앱이 오류로 답하면 웹은 일반 오류 문구를 보인다([T463](tasks/T463-web-account-open.md)).
  iOS는 웹 위의 시트로, Android는 웹 위의 전체 화면으로 연다. 계정을 지우면 WebView의 웹 데이터를 모두 지운다([T465](tasks/T465-ios-account-screens.md), [T467](tasks/T467-android-account-screens.md)).

### 무엇을 어떤 길로

| 기능 | 길 | 까닭 |
| --- | --- | --- |
| 공유 | `share.open` | Android WebView에 Web Share가 없다 |
| 진동 | `haptics.play` | iOS WebView에 Vibration API가 없다 |
| 업무 시각 알림 | `reminders.replace` | 두 WebView 모두 웹 알림이 없다 |
| 캘린더에 더하기 | `calendar.addEvent` | 시스템 화면을 띄우므로 권한이 필요 없다 |
| 끝난 세션 잇기 | `session.renew` | 앱만 표를 받을 수 있다 |
| 로그아웃 알리기 | `session.end` | 앱 세션을 앱이 직접 끝내야 웹 세션이 되살아나지 않는다 |
| 비밀번호 변경, 계정 삭제 | `account.open` | 비밀번호는 네이티브 화면에서만 넣는다 |
| 다른 사이트 링크 | 평범한 링크 | 앱이 출처를 보고 브라우저로 연다. 메시지가 필요 없다 |

카메라, 마이크, 위치는 지금 쓰는 곳이 없고 웹의 `Permissions-Policy`도 막고 있다(`security-headers.ts`). 쓰게 되면 웹 표준으로 부르고 앱은 권한 콜백만 잇는다.

### 권한

```
업무에 알림을 켠다 → getPermission
  undetermined → requestPermission → 시스템 창
  denied       → "설정에서 켜기" → openSettings → 돌아오면 다시 getPermission
  granted      → reminders.replace
```

- **앱을 켤 때 묻지 않는다.** 사용자가 알림을 켜는 순간에 묻는다. iOS는 한 번만 물을 수 있다.
- **미리 알리는 화면을 웹에 두지 않는다.** 단추의 규칙이 두 플랫폼에서 서로 어긋난다. 필요하면 앱이 플랫폼의 규칙대로 그린다.
- **거절해도 앱은 그대로 쓸 수 있다.** Apple 4.5.4의 요구이기도 하다.

### 업무 시각 알림 — 기기에서 먼저

| | 기기에 예약(`reminders.replace`) | 서버 푸시 |
| --- | --- | --- |
| BFF | 바꾸지 않는다 | 기기 등록, 시간대, 발송 작업이 필요하다 |
| 다른 기기에서 고친 업무 | 이 기기에서 앱을 열어야 반영된다 | 바로 반영된다 |
| 다른 기기에서 끊은 세션 | 앱을 열 때까지 알림이 남는다 | 서버가 멈춘다 |
| 정확한 시각 | Android의 정확하지 않은 알람은 1시간까지, Doze에서는 더 늦을 수 있다([T420](tasks/T420-android-stage-zero-measurements.md)). 정확한 알람은 권한이 따로다 | 전달 시각을 보장하지 않는다 |

**기기 예약으로 시작하고, 여러 기기를 쓰는 사람이 늘면 푸시로 옮기기를 권한다.** 웹이 부르는 이름은 그대로 두고 안만 바꿀 수 있다.

- 웹은 오늘부터 7일의 업무를 가까운 순서로 최대 50개 보낸다. iOS는 앱 하나에 64개까지만 지킨다.
  **넘치면 가까운 것이 아니라 나중에 더한 64개가 남고, 오류도 나지 않는다**(시뮬레이터, [T415](tasks/T415-ios-stage-zero-measurements.md)). `reminders.replace`는 통째로 바꾸므로 50개를 지키면 더하는 순서는 상관없다.
- Android의 상한은 앱 하나에 500개다. 넘기면 예외가 난다([T420](tasks/T420-android-stage-zero-measurements.md)). 50개는 그 안이다.
- 시간대를 붙이지 않고 날짜와 시각만 보낸다. 업무가 그렇게 저장되고, 여행 중에도 그곳의 시각에 울린다.
- 누르면 `/tasks/<id>`를 연다. 링크와 같은 `path.opened` 길이다.
- 제목은 잠금 화면에 보인다. 가리는 설정을 함께 둔다.

서버 푸시로 옮길 때는 앱이 앱 세션으로 기기 토큰을 BFF에 등록한다. 웹과 브리지는 거치지 않는다.
등록은 앱 세션에 묶고, 로그아웃이 세션과 함께 지운다. 토큰 하나의 주인은 늘 한 계정이다.

## 7. 보안

| 위협 | 막는 곳 |
| --- | --- |
| 웹의 XSS가 브리지를 부른다 | 부를 수 있는 것을 작게 둔다. 토큰, 파일 경로, 임의 주소 열기, 조용한 결제 같은 메서드는 만들지 않는다 |
| iframe이나 다른 사이트가 부른다 | 메인 프레임과 정확한 출처만 받는다 |
| 악성 링크로 앱을 연다 | 출처를 확인하고 경로만 쓴다. 링크만으로 무언가를 바꾸거나 지우지 않는다 |
| WebView를 들여다본다 | 배포판은 `isInspectable`과 `setWebContentsDebuggingEnabled`를 끈다 |
| 잃어버린 기기 | 토큰은 보안 저장소에, 쿠키와 사본은 앱 저장소에만 있다. 사용자는 "모든 기기에서 로그아웃"으로 끊는다 |
| 너무 큰 메시지 | 64KB를 넘으면 버린다. 이 숫자는 판단이다. 문서에 정해진 상한은 없다 |

## 8. 호환과 출시

- **계약은 더하기만 한다.** 메서드, 이벤트, 선택 값을 더한다. 뜻을 바꿔야 하면 새 이름을 만든다.
- **능력은 있거나 없거나다.** 일부만 되는 앱은 그 능력을 알리지 않는다.
- **`protocol` 숫자는 1에서 올리지 않는 것이 목표다.** 모양 자체를 바꿔야 할 때만 올리고, 웹은 두 판을 함께 지원한다.
- **Swift와 Kotlin의 열거형에는 "모르는 값"을 둔다.** 값을 더했을 때 옛 앱이 깨지지 않게 한다.
- **너무 낡은 앱은 막는다.** `pub.appConfig`의 `minSupportedAppVersion`이 `{ ios, android }`로 플랫폼마다 답한다(T418). 로그인 없이 읽는 공개 조회라 앱이 켤 때 직접 읽는다.
  값은 BFF의 `BFF_MIN_APP_VERSION_IOS`·`BFF_MIN_APP_VERSION_ANDROID`로 정한다([deployment.md](operations/deployment.md)의 "네이티브 앱의 최소 버전"). 읽지 못하면 막지 않는다. iOS와 Android 모두 켤 때 읽고 막는다([T461](tasks/T461-ios-minimum-version.md), [T462](tasks/T462-android-minimum-version.md)).
- **탈이 난 기능은 웹에서 끈다.** 웹은 바로 배포되므로 부르지 않게 바꾸는 것이 가장 빠르다.

### 타입을 만드는 때

지금은 메서드가 아홉이라 Swift와 Kotlin을 손으로 쓰고, 같은 예시 JSON으로 맞춘다.
메서드가 스물을 넘거나 브리지를 고치는 팀이 둘이 되면 JSON Schema(`@valibot/to-json-schema`)에서 만드는 것으로 옮긴다. 스물은 판단이다.

## 9. 시험과 관찰

| 층 | 무엇으로 |
| --- | --- |
| 계약 | `native-bridge.examples.json`을 세 언어가 읽는다 |
| 웹 | 가짜 전송 계층을 넣은 vitest. 답이 없음, 늦은 답, 다시 연결 |
| 앱의 처리기 | WebView 없이 Dispatcher에 문자열을 넣는 단위 테스트 |
| BFF | 표를 두 번 쓰기, 만료된 표, 표를 낸 뒤의 비밀번호 변경, 한쪽 로그아웃이 둘을 끝내는가 |
| 이어진 것 | 실제 WebView로 로그인, 탭, 뒤로 가기, 다시 켜기. Espresso-Web과 XCUITest |

앱이 남길 것은 넷이다. WebView 프로세스 종료, 연결까지 걸린 시간, 실패한 요청의 이름과 코드, WebView의 버전. 값과 계정은 남기지 않는다.
Android에서 처리하지 않은 렌더러 종료는 Play Console에 나오지 않으므로 앱이 남기는 것이 유일한 기록이다.

Android는 첫 화면이 WebView이므로 [`startUpWebView`](https://developer.android.com/develop/ui/views/layout/webapps/optimize-webview-startup)를 앱이 켜지자마자 부른다.

## 10. 만드는 순서

[뼈대 문서의 단계](native-app-architecture.md#단계)에 나눠 넣는다.

| 단계 | 여기서 더하는 것 |
| --- | --- |
| 1 | 먼저 BFF의 이어진 세션과 표. 다음으로 계약, 프로토콜, 연결하기, 웹의 세션 잇기 자리와 연결 시점, 네이티브 화면 넷, `session.renew`, `account.open`, `cookies.changed`, 최소 버전 |
| 2 | `chrome.changed`, `tab.selected`, `back.pressed`, `layout.changed`, 진동 |
| 3 | `path.opened`, 공유, 캘린더 |
| 4 | 알림 권한과 `reminders.replace` |

0단계에서 iOS 실기기로 더 잴 것: 강제 종료 뒤의 쿠키, 연결까지의 시간(10초 제한이 맞는지), 실제 망에서 끊긴 SSE, 잠금 화면에서 예약 알림이 늦는 정도.
시뮬레이터로 답한 것은 [T415](tasks/T415-ios-stage-zero-measurements.md)에 있다. Android의 답과 재지 못한 것은 에뮬레이터에서 잰 [T420](tasks/T420-android-stage-zero-measurements.md)에 있다.
