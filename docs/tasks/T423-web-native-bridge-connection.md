# T423 — 웹이 브리지로 앱에 연결을 청한다 (전송 계층, 프로토콜, 시작 즉시 `initialize`)

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

[T421](T421-decide-in-app-detection.md)은 앱 안인지를 전송 계층과 `initialize`의 답으로 브라우저에서만 판단하고,
클라이언트 코드가 뜨자마자 `initialize`를 보내며, 전송 계층이 있는데 답이 없으면 '알 수 없음'으로 본다고 정했다
(`docs/native-bridge-design.md`의 §1 계층과 §2 "연결하기").

- 웹에는 브리지 코드가 없었다. `apps/web/src/app/native-bridge`가 없고 `apps/web/src/router.tsx`의 `getRouter()`에도 연결이 없었다(main f79db615).
- 계약은 [T417](T417-native-bridge-contract.md)이 `packages/shared/src/native-bridge.ts`에 두었다. 메서드는 `nativeMethods`,
  답의 봉투는 `nativeAnswerSchema`, 너그럽게 받는 답과 받지 않는 답은 `native-bridge.examples.json`의 `tolerated`·`rejected`다.
- 시간 제한은 §2 "오류와 시간 제한"이 정했다. 창을 띄우지 않는 요청은 5초, `session.renew`는 15초, 창을 띄우는 `account.open`은 제한이 없다.

이번 PR은 연결을 시작만 한다. `_app`의 `beforeLoad`가 연결을 기다리는 것, 다시 시도 화면, `initialized`, 세션을 다시 잇는 함수는
다음 회차(w2)가 한다.

## 작업 내용

`apps/web/src/app/native-bridge/`에 세 파일을 둔다.

- `transport.ts`: `detectNativeTransport(host)`는 `NativeTransport`(`send`, `listen`) 또는 `null`이다.
  - iOS: `webkit.messageHandlers.tooday.postMessage`가 함수이면 그것으로 보낸다. window의 `tooday:native` 이벤트에서 `detail`이 문자열일 때만 받는다.
  - Android: `window.tooday`에 `postMessage`, `addEventListener`, `removeEventListener`가 모두 함수이면 그것으로 보낸다. 그 객체의 `message` 이벤트에서 `data`가 문자열일 때만 받는다.
  - 둘 다 있으면 iOS다. 모양은 valibot의 `v.is`로 본다. 값을 복사하지 않아 `postMessage`를 원래 객체에서 부른다.
  - 판별은 window 이름 충돌에 견고하다. `id`·`name`을 가진 요소와 `name`을 가진 프레임의 창도 window의 속성이 된다
    ([named access](https://html.spec.whatwg.org/multipage/nav-history-apis.html#named-access-on-the-window-object)).
    - 값이 창(`value.window === value`)이면 고르지 않는다. 프레임의 창은 `postMessage`·`addEventListener`를 가져 모양만으로는 거를 수 없다.
    - `window`는 다른 출처 창에서도 읽을 수 있는 속성이다([CrossOriginProperties](https://html.spec.whatwg.org/multipage/nav-history-apis.html#crossoriginproperties-(-o-))). 그래서 다른 출처 창도 던지지 않고 거른다.
    - 그 밖에 판별 중에 난 예외는 없음으로 본다. `getRouter()`는 판별 때문에 던지지 않는다.
- `protocol.ts`: `createNativeBridge(transport)`는 `call(method, params)`와 `notify(event)`를 준다.
  - id는 `crypto.randomUUID()`다. 답은 먼저 `{ id: string }`으로 기다리는 요청을 찾고, 없으면 버린다. JSON이 아닌 글도 버린다.
  - 찾으면 `nativeAnswerSchema`로 거르고, `error`면 `NativeCallError(code)`, 아니면 메서드의 `result` 스키마로 다시 거른다. 맞지 않으면 `NativeProtocolError`다.
  - 시간 제한은 `NATIVE_TIMEOUTS_MS`(`Record<NativeMethod, number | null>`)다. 메서드를 더하면 제한을 정하지 않은 것이 컴파일 오류다. 지나면 `NativeTimeoutError`이고 그 뒤의 답은 버린다.
  - 보내기가 던지면 기다림과 타이머를 걷고 그 오류로 거절한다.
  - `close()`는 듣기를 떼고, 기다리던 요청과 그 뒤의 요청을 `NativeClosedError`로 거절한다.
- `connection.ts`: `startNativeConnection(transport | null)`은 `browser`, `app`(능력과 브리지), `unknown` 가운데 하나로 풀린다. 거절하지 않는다.
  - `null`이면 아무것도 보내지 않고 `browser`다.
  - `initialize { protocol: NATIVE_PROTOCOL }`를 부르는 즉시(첫 `await` 전에) 한 번 보낸다. 프로토콜이 다르거나 오류, 계약에 맞지 않는 답, 시간 초과는 `unknown`이다.
  - `app`이 아니면 브리지를 닫는다. 다음 회차가 다시 시도를 붙여도 리스너가 쌓이지 않는다.
  - 능력은 `nativeMethods`에 있고 `initialize`가 아닌 이름만 남긴다. 타입은 `ReadonlySet<NativeCapability>`다.
- `router.tsx`: `getRouter()`가 브라우저(`typeof window !== 'undefined'`)에서만 `startNativeConnection(detectNativeTransport(window))`를 부르고,
  서버에서는 `browser`로 둔다. 그 Promise를 `RouterAppContext.nativeConnection`(`router-context.ts`)으로 넘긴다. 아무도 기다리지 않는다.

### 설계와 다르게 한 곳

- `createNativeBridge`는 옵션(`randomId`, `timeouts`)을 받지 않는다. id는 테스트가 보낸 글에서 읽고, 시간은 가짜 타이머로 움직여 주입이 필요 없다.
  받는 쪽에 기본값을 두지 않는다는 [type-safety.md](../conventions/type-safety.md)의 규칙과도 맞다.
- Android 판별에 `removeEventListener`도 함수인지 본다. `listen`이 돌려준 함수가 그것을 부른다. 주입된 객체는 세 메서드를 모두 가진다
  ([WebViewCompat.addWebMessageListener](https://developer.android.com/reference/androidx/webkit/WebViewCompat)).
- `RouterAppContext`에 칸이 하나 늘어 그 문맥을 직접 만드는 `apps/web/src/app/task-detail-delete.test.tsx`에 `nativeConnection`을 한 줄 더했다.

### 기각한 대안

| 대안 | 기각한 까닭 |
| --- | --- |
| `WKScriptMessageHandlerWithReply` | Android에 같은 것이 없다(§2) |
| 모듈을 읽어 들일 때 연결을 시작 | SSR과 테스트가 window를 건드린다. 라우터를 만들 때가 클라이언트의 시작이다 |
| `__root`의 `useEffect`에서 시작 | 하이드레이션 뒤라 T421이 정한 "시작 즉시"보다 늦다 |
| 창 판별 대신 `Object.hasOwn(window, name)`으로 스크립트가 넣은 값만 고르기 | 이름으로 잡힌 값은 window의 자기 속성이 아니라서 같은 일을 한다. Android 에뮬레이터에서 주입 객체는 `Object.hasOwn(window, 'tooday')`가 참이었다. 그러나 WKWebView의 `webkit`이 window의 자기 속성인지는 iOS 기기에서 재야 알 수 있다. 창 판별은 주입 객체가 창이 아니기만 하면 되어 플랫폼마다 잴 것이 적다 |
| 모르는 능력까지 Set에 남기기 | 타입이 `string`으로 넓어진다. 스키마가 받는 것(T417)과 웹이 쓰는 것은 다른 문제다 |

## 완료 기준

- [x] 판별, 받기, `call`, 예시 JSON, 시간 제한, 연결, 서버의 `getRouter()` 테스트가 있다.
- [x] 설계의 변이 표와 절반·느슨하게 하는 변이를 돌려 테스트가 잡는다(아래 작업 로그).
- [x] typecheck, biome, `lint:deps`, 웹 테스트가 통과한다. `features`는 `app`을 가져오지 않는다.
- [x] bridge §1에 실제 파일 자리를 적고, arch의 `app/native-bridge.ts`를 `app/native-bridge/`로 고쳤다.

## 대화 기록

> **사용자**: 최종적으로 네이티브 앱을 연동을 모두 마무리 하도록 회차를 더 진행해서 네이티브 앱 연동까지 진행해라

## 작업 로그

- 2027-01-01: 세 파일과 라우터 연결, 테스트를 넣었다.
  - 검사: `apps/web`의 `tsc --noEmit`, `biome check`(이 PR의 파일에 경고 없음), `lint:deps`, 웹 vitest 전체.
  - 변이 24개를 하나씩 넣어 `src/app/native-bridge`와 `src/router.test.ts`를 돌렸다. 23개를 잡았다.
    - 잡은 것: id를 보지 않고 가장 오래된 요청을 풂, `jsonrpc`를 보지 않음, 봉투에서 result·error 함께 있음을 받음, `result` 스키마 검사를 뺌,
      `error` 답을 성공으로 봄, 시간 제한을 모두 5초로, `account.open`에도 5초, 답이 와도 타이머를 걷지 않음, `'tooday' in window`로 판별,
      Android의 `removeEventListener` 확인을 뺌, iOS와 Android 순서를 바꿈, 브라우저에서도 listen을 닮, iOS·Android 받기가 문자열이 아닌 값을 받음(각각),
      그만 받기가 떼지 않음(각각), 능력을 거르지 않음, 모르는 이름만 거름, `initialize`만 거름, 프로토콜을 `<`로만 봄, 오류를 `browser`로 봄,
      서버에서도 연결을 시작, 연결을 한 틱 늦게 시작.
    - 남은 것: 시간 초과 뒤 기다림 목록에서 지우지 않는 변이. 늦은 답이 이미 거절된 Promise를 다시 거절하려 해 겉으로 달라지는 것이 없다. 목록 하나가 남는 것뿐이다.
  - 첫 묶음 크기(`vite build`, 운영 빌드, `.output/public/assets/index-*.js`, 실행 1). main f79db615의 614,655바이트(br 169,860, gzip 199,111)에서
    619,272바이트(br 171,207, gzip 200,450)로, 4,617바이트(br 1,347) 늘었다. 브리지 코드는 첫 묶음에만 든다(`tooday:native`가 든 파일 하나).
  - 운영 빌드를 `node .output/server/index.mjs`로 띄워 `/login`, `/signup`, `/`가 200으로 그려지는 것을 봤다. 실제 브라우저와 앱에서는 돌리지 않았다.
- 2027-01-02: 리뷰 지적 R1(판별이 window 이름 충돌에 견고해야 한다)과 S1(`app`이 아니면 듣기를 뗀다)을 반영했다.
  - 테스트를 더했다. 같은 출처 프레임(그 안에 이름으로 잡힌 프레임을 둔 것 포함), 다른 출처 프레임(`window`와 `postMessage` 말고는 읽으면 던진다), 읽으면 던지는 값에서 없음이고,
    그런 window에서도 `getRouter()`가 던지지 않고 연결이 `browser`다. `close()`와, `unknown`일 때 듣기를 뗀 것도 본다.
  - 변이 33개를 돌려 32개를 잡았다. 새로 넣은 것: 판별의 try/catch를 뺌, `tooday`·`webkit`의 창 판별을 각각 뺌, 창 판별이 늘 거짓, `close`가 듣기를 떼지 않음,
    `close`가 기다림을 거절하지 않음, `unknown`에서 닫지 않음, 프로토콜이 다를 때만 닫지 않음, 닫은 뒤의 `call`이 보냄. 남은 것은 앞의 것과 같다.
  - Android 에뮬레이터(임시 AVD, android-36 google_apis arm64, WebView 133.0.6943.137)에서 T420 시제품이 `addWebMessageListener`로 넣은 `window.tooday`에
    새 판별을 돌렸다. 전송 계층으로 잡혔고(`window` 속성 없음, `Object.hasOwn(window, 'tooday')` 참), 그것으로 `initialize`를 보내 답을 받았다.
    `<iframe name="tooday">`와 `<div id="webkit">`을 더해도 주입 객체가 그대로 잡혔다. iOS의 `window.webkit`은 잴 수단이 없어 T424 이후에 확인한다.
  - 검사: `bun run typecheck`, `bun run check`, `bun run lint`, `bun run lint:deps`, 웹 vitest 전체.
