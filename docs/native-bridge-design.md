# 네이티브 앱과 WebView의 연동 상세 설계

> 상태: **설계 제안(미구현)**. 이벤트, 데이터, 인증, 네이티브 기능 호출을 다룬다.
> 앱의 뼈대는 [native-app-architecture.md](native-app-architecture.md), 근거가 된 조사는
> [research/2027-01-01-native-webview-architecture.md](research/2027-01-01-native-webview-architecture.md)에 있다.

## 원칙 다섯

1. **데이터마다 주인은 하나다.** 나머지는 읽기 전용 사본이거나 아예 갖지 않는다.
2. **웹 표준으로 되면 브리지를 만들지 않는다.**
3. **실패를 알아야 하면 요청, 몰라도 되면 이벤트다.**
4. **앱 버전이 아니라 기능이 있는지를 묻는다.**
5. **브리지로 세션 토큰을 보내지 않는다.** XSS가 부를 수 있는 길이다.

## 1. 계층

```
웹  features ──▶ shared/native-features   화면이 쓰는 인터페이스(공유, 진동, 알림)
                      ▲ router.tsx가 구현을 넣는다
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
- **앱의 Handler는 서로 모른다.** 기능을 더할 때는 Handler 하나와 계약 하나만 는다.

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
      tabBarHeight: v.number(),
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
 │                                   │ 하이드레이션을 마친다
 │ ◀──────────── initialize 요청 ─── │
 │ ─ capabilities, tabBarHeight ───▶ │
 │ ◀──────────────── initialized ─── │  여기부터 앱도 이벤트를 보낸다
 │ ◀── session.changed, chrome.changed │  지금 상태를 한 번 보낸다
 │ 시작 화면을 걷고 탭바를 보인다       │
```

- **웹이 먼저 말한다.** Android는 웹이 먼저 보내야 앱이 답할 길이 생긴다.
- **새 `initialize`가 오면 앱은 앞 문서의 것을 모두 버린다.** 다시 읽기와 프로세스 종료가 모두 이 길로 복구된다.
- **요청의 `id`는 무작위 UUID다.** 앞 문서가 부른 답이 새 문서에 늦게 와도 맞는 `id`가 없어 버려진다.
- **10초 안에 `initialize`가 없으면** 앱은 오류 화면과 "다시 시도"를 보인다. 10초는 시작값이고 0단계에서 잰다.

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
- 창을 띄우지 않는 요청은 5초를 기다린다. 창을 띄우는 요청은 사용자가 답할 때까지 기다린다.
- **시간이 지났다고 실패한 것은 아니다.** 앱은 이미 했을 수 있다. 그래서 상태를 바꾸는 요청은 여러 번 해도 결과가 같게 만든다. `reminders.replace`가 "더하기"가 아니라 "통째로 바꾸기"인 까닭이다.
- `message`에는 이름만 싣는다. 값과 사용자 정보는 넣지 않는다([CLAUDE.md](../CLAUDE.md)의 오류 규칙).

### 앱의 입구

iOS:

```swift
func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
  guard message.frameInfo.isMainFrame,
        webOrigin.matches(message.frameInfo.securityOrigin),
        let text = message.body as? String else { return }
  dispatcher.receive(text)
}

func send(_ text: String) {
  webView?.callAsyncJavaScript(
    "window.dispatchEvent(new CustomEvent('tooday:native', { detail: message }))",
    arguments: ["message": text], in: nil, in: .page, completionHandler: nil)
}
```

Android:

```kotlin
WebViewCompat.addWebMessageListener(webView, "tooday", setOf(webOrigin)) { _, message, _, isMainFrame, reply ->
  if (!isMainFrame || message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
  val text = message.data ?: return@addWebMessageListener
  dispatcher.receive(text) { answer -> reply.postMessage(answer) }
}
```

두 코드는 문서를 보고 썼고 컴파일하지 않았다. 콜백은 메인 스레드에서 돌므로 파일과 네트워크 일은 다른 스레드로 넘긴다.

## 3. 이벤트

### 목록

| 이벤트 | 방향 | 싣는 것 | 종류 |
| --- | --- | --- | --- |
| `initialized` | 웹 → 앱 | 없음 | 연결 |
| `chrome.changed` | 웹 → 앱 | `tab`, `sheetOpen` | 상태 |
| `session.changed` | 웹 → 앱 | `account`(계정 표시, 없으면 `null`) | 상태 |
| `cookies.changed` | 웹 → 앱 | 없음 | 동작 |
| `haptics.play` | 웹 → 앱 | `style` | 동작 |
| `tab.selected` | 앱 → 웹 | `tab` | 동작 |
| `back.pressed` | 앱 → 웹 | 없음 | 동작 |
| `path.opened` | 앱 → 웹 | `path` | 동작 |
| `layout.changed` | 앱 → 웹 | `tabBarHeight` | 상태 |

### 규칙

- **상태 이벤트는 바뀐 것이 아니라 지금의 전부를 싣는다.** 하나를 잃거나 두 번 받아도 마지막 것이 맞다.
- **동작 이벤트는 사용자가 방금 한 일이다.** 잃으면 사용자가 다시 누른다. 쌓아 두었다 나중에 보내지 않는다.
- **예외는 `path.opened` 하나다.** 알림이나 링크로 연 경로는 잃으면 안 된다. 연결 전에 온 것은 마지막 하나만 기억했다가 `initialize`의 답에 `openPath`로 싣는다.
- **업무 변경은 브리지 이벤트로 만들지 않는다.** 이미 SSE 신호와 커서가 한다.
- **앱이 뒤로 갔다 온 것도 만들지 않는다.** 웹 표준인 `visibilitychange`를 쓴다. 두 WebView에서 오는지는 0단계에서 잰다.
- 모르는 이벤트는 버린다.

## 4. 데이터

### 누가 주인인가

| 데이터 | 주인 | 다른 쪽 |
| --- | --- | --- |
| 업무, 프로젝트 | BFF(PostgreSQL) | 웹의 TanStack DB가 사본을 갖는다. 앱은 갖지 않는다 |
| 지금 탭과 화면 | 웹의 주소 | 앱은 받은 것을 보인다 |
| 로그인한 계정 | BFF의 세션 | 웹이 확인하고 앱에 표시(`accountTag`)만 알린다 |
| 알림 권한, 기기 기능 | 앱(운영체제) | 웹은 필요할 때 묻고 저장하지 않는다 |
| 예약한 알림 | 웹이 보낸 마지막 목록 | 앱은 그 목록을 그대로 예약한다 |

**앱은 업무를 고치지 않는다.** 알림에서 "완료"를 누르는 기능이 생겨도 앱이 사본을 고치지 않고, 웹을 열거나 BFF를 부른다.
Uber가 겪은 "지금의 장바구니가 무엇인가"라는 문제를 여기서 막는다.

### 앱에 사본이 필요할 때

예약 알림과 위젯은 웹이 떠 있지 않아도 업무를 알아야 한다. 이때만 웹이 사본을 만들어 넘긴다.

```
BFF ──▶ 웹의 업무 캐시 ──(필요한 필드만)──▶ 앱의 저장소 ──▶ 예약 알림 · 위젯
                          한 방향. 되돌아오지 않는다
```

- **통째로 바꾼다.** 조금씩 더하고 빼지 않는다.
- **계정 표시를 함께 적는다.** 지금 계정과 다르면 앱이 버린다.
- **작게 만든다.** 제목, 날짜, 시각, id뿐이다.
- **로그아웃하면 지운다.** `session.changed`의 `account`가 `null`이거나 달라지면 사본, 예약 알림, 배지를 모두 지운다.
- 앱의 저장소에만 둔다. iOS 위젯이 생기면 App Group으로 옮긴다.

### 하지 않는 것

- **업무를 IndexedDB에 두지 않는다.** WebView의 저장소는 통째로 비워질 수 있고, 지금의 웹도 오프라인을 지원하지 않는다. 오프라인이 필요해지면 따로 설계한다.
- **Service Worker를 쓰지 않는다.** iOS에서는 App-Bound Domains를 켜야 돈다.

## 5. 인증

### 고른 것 — 웹 쿠키만

```
로그인   웹의 폼 ──▶ BFF ──Set-Cookie──▶ WebView의 쿠키 저장소
갱신     웹이 지금처럼 한다 ──▶ cookies.changed ──▶ Android는 디스크에 적는다
로그아웃 웹 ──▶ BFF가 세션을 끝내고 쿠키를 지운다 ──▶ session.changed(null) ──▶ 앱이 사본을 지운다
```

- **앱은 세션을 판단하지 않는다.** 만료, 폐기, 계정 변경은 웹이 BFF의 답으로 알고 `session.changed`로 알린다.
- **앱은 쿠키를 읽거나 만들지 않는다.** 할 수는 있지만 세션의 주인이 둘이 된다.
- **`cookies.changed`를 보내는 자리는 이미 있다.** `app/session-cookies.ts`의 `COOKIE_EFFECT`가 쿠키를 바꾸는 요청을 모두 안다. 새 요청을 더해도 빠지지 않는다.
- 비밀번호 로그인은 OAuth 인가 요청이 아니므로 RFC 8252의 WebView 금지에 들지 않는다.

### 바뀌는 때

| 생긴 일 | 할 일 |
| --- | --- |
| 소셜 로그인 | 시스템 브라우저(`ASWebAuthenticationSession`, Auth Tab)에서 한다. WebView는 금지다. 끝나면 아래의 표로 WebView에 세션을 만든다 |
| 패스키 | WebView에서 할 수 있다. iOS는 `webcredentials` 연결, Android는 `setWebAuthenticationSupport`를 켠다. BFF가 Android의 출처 모양을 받아야 한다 |
| 앱이 BFF를 직접 부르는 기능 | 앱이 자기 세션을 따로 갖는다. 아래를 본다 |
| 앱 잠금 | 생체 인증으로 화면을 가린다. 세션과는 관계없다 |

### 앱이 세션을 가져야 할 때의 길

**네이티브에서 로그인한 뒤 웹으로 넘기는 것만 한다.** BFF의 `X-Client: native`가 이 자리다.

1. 앱이 로그인해 자기 토큰을 Keychain이나 Keystore로 지킨 저장소에 둔다.
2. 앱이 BFF에서 표를 받는다. 무작위 값이고, 60초 안에 한 번만 쓸 수 있고, 저장소에는 해시만 둔다.
3. WebView가 표를 BFF에 내면 BFF가 **새 세션**의 쿠키를 `Set-Cookie`로 준다. 앱과 웹이 리프레시 토큰을 나눠 쓰지 않는다.
4. 표는 주소에 남지 않게 본문으로 보낸다. 로그인 CSRF를 막기 위해, 표를 받은 그 앱의 WebView인지 확인하는 값도 함께 묶는다.

**거꾸로 웹의 세션을 앱의 토큰으로 바꾸는 길은 만들지 않는다.** 웹에 XSS가 생기면 공격자가 그 길로 토큰을 꺼낼 수 있어 T051이 막은 것이 풀린다.

## 6. 네이티브 기능

### 부르는 길

```tsx
const share = useNativeFeature('share');
return share ? <Button onClick={() => share.open({ text: task.title })}>{t.common.share}</Button> : null;
```

- 기능이 없으면 `null`이라, 화면은 없을 때를 다루지 않고는 컴파일되지 않는다.
- 서버가 그릴 때와 연결 전에는 늘 `null`이다. 하이드레이션이 어긋나지 않는다.
- 웹 표준으로 대신할 수 있으면 브라우저 구현을 넣는다. 공유는 `navigator.share`가 그렇다.

### 무엇을 어떤 길로

| 기능 | 길 | 까닭 |
| --- | --- | --- |
| 공유 | `share.open` | Android WebView에 Web Share가 없다 |
| 진동 | `haptics.play` | iOS WebView에 Vibration API가 없다 |
| 업무 시각 알림 | `reminders.replace` | 두 WebView 모두 웹 알림이 없다 |
| 캘린더에 더하기 | `calendar.addEvent` | 시스템 화면을 띄우므로 권한이 필요 없다 |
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
| 정확한 시각 | Android는 조금 늦을 수 있다. 정확한 알람은 권한이 따로다 | 전달 시각을 보장하지 않는다 |

**기기 예약으로 시작하고, 여러 기기를 쓰는 사람이 늘면 푸시로 옮기기를 권한다.** 웹이 부르는 이름은 그대로 두고 안만 바꿀 수 있다.

- 웹은 오늘부터 7일의 업무를 가까운 순서로 최대 50개 보낸다. iOS가 [가까운 64개만 지키기](https://developer.apple.com/documentation/uikit/uilocalnotification) 때문이다. 이 숫자는 지금은 쓰지 않는 API의 문서에 있어 0단계에서 확인한다.
- 시간대를 붙이지 않고 날짜와 시각만 보낸다. 업무가 그렇게 저장되고, 여행 중에도 그곳의 시각에 울린다.
- 누르면 `/tasks/<id>`를 연다. 링크와 같은 `path.opened` 길이다.
- 제목은 잠금 화면에 보인다. 가리는 설정을 함께 둔다.

서버 푸시로 옮길 때는 기기 토큰을 웹이 BFF에 등록한다. 앱이 토큰을 웹에 주고 웹이 쿠키로 보내면 앱이 세션을 가질 까닭이 없다. 푸시 토큰은 세션 토큰이 아니라서 원칙 5와 어긋나지 않는다.
등록은 세션에 묶고, 로그아웃이 세션과 함께 지운다. 토큰 하나의 주인은 늘 한 계정이다.

## 7. 보안

| 위협 | 막는 곳 |
| --- | --- |
| 웹의 XSS가 브리지를 부른다 | 부를 수 있는 것을 작게 둔다. 토큰, 파일 경로, 임의 주소 열기, 조용한 결제 같은 메서드는 만들지 않는다 |
| iframe이나 다른 사이트가 부른다 | 메인 프레임과 정확한 출처만 받는다 |
| 악성 링크로 앱을 연다 | 출처를 확인하고 경로만 쓴다. 링크만으로 무언가를 바꾸거나 지우지 않는다 |
| WebView를 들여다본다 | 배포판은 `isInspectable`과 `setWebContentsDebuggingEnabled`를 끈다 |
| 잃어버린 기기 | 쿠키와 사본은 앱 저장소에만 있다. 사용자는 "모든 기기에서 로그아웃"으로 끊는다 |
| 너무 큰 메시지 | 64KB를 넘으면 버린다. 이 숫자는 판단이다. 문서에 정해진 상한은 없다 |

## 8. 호환과 출시

- **계약은 더하기만 한다.** 메서드, 이벤트, 선택 값을 더한다. 뜻을 바꿔야 하면 새 이름을 만든다.
- **능력은 있거나 없거나다.** 일부만 되는 앱은 그 능력을 알리지 않는다.
- **`protocol` 숫자는 1에서 올리지 않는 것이 목표다.** 모양 자체를 바꿔야 할 때만 올리고, 웹은 두 판을 함께 지원한다.
- **Swift와 Kotlin의 열거형에는 "모르는 값"을 둔다.** 값을 더했을 때 옛 앱이 깨지지 않게 한다.
- **너무 낡은 앱은 막는다.** `pub.appConfig`에 `minSupportedAppVersion`이 이미 있다. 로그인 없이 읽는 공개 조회라 앱이 켤 때 직접 읽는다.
  지금 값은 `0.0.0` 하나로 고정돼 있어, 플랫폼마다 나누고 설정으로 바꿀 수 있게 해야 한다. 읽지 못하면 막지 않는다.
- **탈이 난 기능은 웹에서 끈다.** 웹은 바로 배포되므로 부르지 않게 바꾸는 것이 가장 빠르다.

### 타입을 만드는 때

지금은 메서드가 일곱이라 Swift와 Kotlin을 손으로 쓰고, 같은 예시 JSON으로 맞춘다.
메서드가 스물을 넘거나 브리지를 고치는 팀이 둘이 되면 JSON Schema(`@valibot/to-json-schema`)에서 만드는 것으로 옮긴다. 스물은 판단이다.

## 9. 시험과 관찰

| 층 | 무엇으로 |
| --- | --- |
| 계약 | `native-bridge.examples.json`을 세 언어가 읽는다 |
| 웹 | 가짜 전송 계층을 넣은 vitest. 답이 없음, 늦은 답, 다시 연결 |
| 앱의 처리기 | WebView 없이 Dispatcher에 문자열을 넣는 단위 테스트 |
| 이어진 것 | 실제 WebView로 로그인, 탭, 뒤로 가기, 다시 켜기. Espresso-Web과 XCUITest |

앱이 남길 것은 넷이다. WebView 프로세스 종료, 연결까지 걸린 시간, 실패한 요청의 이름과 코드, WebView의 버전. 값과 계정은 남기지 않는다.
Android에서 처리하지 않은 렌더러 종료는 Play Console에 나오지 않으므로 앱이 남기는 것이 유일한 기록이다.

Android는 첫 화면이 WebView이므로 [`startUpWebView`](https://developer.android.com/develop/ui/views/layout/webapps/optimize-webview-startup)를 앱이 켜지자마자 부른다.

## 10. 만드는 순서

[뼈대 문서의 단계](native-app-architecture.md#단계)에 나눠 넣는다.

| 단계 | 여기서 더하는 것 |
| --- | --- |
| 1 | 계약, 프로토콜, 연결하기, `session.changed`, `cookies.changed`, 최소 버전 |
| 2 | `chrome.changed`, `tab.selected`, `back.pressed`, `layout.changed`, 진동 |
| 3 | `path.opened`, 공유, 캘린더 |
| 4 | 알림 권한과 `reminders.replace` |

0단계에서 더 잴 것: `visibilitychange`가 오는가, 연결까지 몇 초인가, 예약 알림의 상한과 늦는 정도.
