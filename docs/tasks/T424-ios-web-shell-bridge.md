# T424 — iOS의 WebShell 주인 객체가 브리지로 initialize에 답한다

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

- T419의 `native/ios/TooDay/WebShell/WebShellView.swift:12-25`는 설정, WebView, load를 한 함수에 두었고 `WebNavigator.swift`는 코디네이터였다.
  브리지 처리기를 첫 load 전에 단다는 보장을 구조로 둘 자리가 없었다.
- 브리지는 [native-bridge-design.md](../native-bridge-design.md)의 "앱의 입구", §7(메인 프레임, 정확한 출처, 64KB)에 정해져 있고, 계약과 예시 JSON은
  T417이 `packages/shared/src/native-bridge.ts`와 `native-bridge.examples.json`에 두었다.
- 웹이 `initialize`를 보내는 쪽은 T423이 따로 만든다. 웹이 아직 보내지 않으면 앱에서는 아무 일도 없다.

## 작업 내용

- `WebShell/WebShell.swift`: `@MainActor final class WebShell: NSObject, WKNavigationDelegate`.
  - `init(webOrigin:openExternally:handlers:)`가 설정(`.default()` 저장소), `userContentController.add(transport, contentWorld: .page, name: "tooday")`,
    WKWebView, delegate, DEBUG일 때 `isInspectable`을 한꺼번에 만든다. load는 하지 않는다.
  - `start()`가 웹 출처를 연다.
  - `WebNavigator`의 `decidePolicyFor` 본문을 그대로 옮기고 `WebNavigator.swift`를 지웠다. `LinkPolicy`는 바꾸지 않았다.
- `WebShellView`: `makeCoordinator()`가 `WebShell`을 만들고 `makeUIView`가 `start()`를 부른 뒤 `webView`를 돌려준다.
- `Bridge/`
  - `JSONValue.swift`: `Codable, Sendable, Equatable` 열거형. `Codable` 값과 서로 바꾸는 두 함수를 둔다.
  - `BridgeMessage.swift`: 요청(`BridgeRequest`), 답(`BridgeAnswer`), 오류 코드(`BridgeErrorCode`).
    답은 `result`와 `error` 중 하나만 인코딩한다. 오류 코드는 계약의 여섯 코드와 `unknown(Int)`를 갖고, `message`는 예시 JSON과 같다.
  - `Dispatcher.swift`: `receive(_ text: String) async -> String?`. 65,536바이트(UTF-8) 초과, JSON 아님, `jsonrpc != "2.0"`, `id` 없음(이벤트)은 nil이다.
    모르는 메서드 -32601, 풀지 못한 params -32602, 처리기가 던진 `BridgeErrorCode`는 그 코드, 그 밖은 -32603이다.
    처리기 이름이 겹치거나 `initialize`이면 `precondition`으로 그 이름을 알리며 멈춘다. 이름 검사는 순수 함수 `conflictingMethod(in:)`로 두어 시험한다.
    `initialize`도 처리기 하나로 등록하고, 답의 `capabilities`는 넘겨받은 처리기 이름이다(지금 `[]`).
  - `BridgeHandler`: 이름과 `Decodable` params, `Encodable` 결과를 받는 함수. params를 풀지 못하면 -32602가 된다.
  - `WebViewTransport.swift`: `WKScriptMessageHandler`. 메인 프레임, `WebOrigin(securityOrigin) == webOrigin`, 문자열 본문일 때만 Dispatcher로 넘긴다.
    답은 지금 `webView.url`의 출처가 웹 출처일 때만 `callAsyncJavaScript`의 `arguments`로 `tooday:native` 이벤트에 싣는다. WebView는 `weak`로 갖는다.
- `Links/WebOrigin.swift`: `WKSecurityOrigin`에서 출처를 읽는 생성자. 포트 0은 기본 포트로 본다.
- `.github/workflows/native.yml`: `pull_request`와 `push`의 paths에 `packages/shared/src/native-bridge*`를 더했다.
- 문서: bridge "앱의 입구"의 iOS 부분을 실제 코드 자리로, arch "iOS 앱 열기"의 첫 줄을 고치고 숨은 WebView가 자기 정책을 갖는다는 줄을 더했다.

프로세스 종료와 로드 실패 복구는 `WebShell`의 delegate 메서드 자리로 두고 이번에는 만들지 않았다(i2).

기각한 대안:

| 대안 | 까닭 |
| --- | --- |
| `WebShell` 자신을 메시지 처리기로 등록 | 사용자 스크립트 컨트롤러가 처리기를 강하게 쥐어 순환이 생긴다 |
| `WKScriptMessageHandlerWithReply` | Android와 같은 길(이벤트로 답하기)을 쓴다 |
| `evaluateJavaScript`에 문자열 이어 붙이기 | 주입 위험. `arguments`로 넘긴다 |
| 능력을 고정 배열로 두기 | 처리기를 더할 때 두 곳을 고쳐야 한다 |

## 완료 기준

- [x] 예시 JSON의 모든 요청에 같은 id로 답하고, 메서드 목록을 테스트에 고정하지 않는다
- [x] 실제 WKWebView로 처리기 등록 시점, 왕복, 프레임, 출처, 크기, 문자열 아닌 본문, 늦은 답을 본다
- [x] 설계의 변이 표와 절반·느슨하게 한 변이를 테스트가 잡는다
- [x] T419의 링크 테스트 넷, `TooDayAppTests`, `LinkPolicyTests`, `WebOriginTests`가 그대로 통과한다
- [x] `xcodebuild test` 통과. CI run 53155127686(`macos-26`, Xcode 26.6)에서 테스트 35개가 통과했다. 로컬은 `simctl launch`로 대신 돌렸다

## 대화 기록

> **사용자**(2027-01-01): 최종적으로 네이티브 앱을 연동을 모두 마무리 하도록 회차를 더 진행해서 네이티브 앱 연동까지 진행해라

## 작업 로그

- 2027-01-01: 구현과 테스트를 넣었다. 테스트는 Swift Testing이고 네 묶음이다.
  - `BridgeExamplesTests`: 예시 JSON의 모든 요청에 같은 id로 답한다. `initialize`는 result, 나머지는 예시의 `methodNotFound`와 같다. 답에 null 칸이 없고, 이벤트에는 답하지 않으며, `errors[]`의 이름·코드·message가 `BridgeErrorCode`와 같다.
  - `DispatcherTests`: 능력 목록, 처리기 왕복, 오류 코드 여섯 경우의 id, 요청이 아닌 문자열 여덟 가지, 크기 경계.
  - `WebShellBridgeTests`: `start()` 없이 연 문서의 첫 스크립트가 처리기를 본다. 실제 WKWebView로 왕복(포트를 적은 출처와 기본 포트 출처), 같은 출처 iframe, 포트만 다른 출처, 65,536·65,537바이트와 한글 22,000자, 객체 본문과 `jsonrpc: "1.0"`, 능력, 늦은 답을 웹 출처에서 받고 다른 출처로 옮긴 뒤에는 받지 않음, `WebShell`을 놓으면 WebView도 풀림.
    링크 결정과 나눠 보려고 이 묶음은 navigation delegate를 뗀다. 안 떼면 srcdoc iframe과 다른 출처 문서를 `LinkPolicy`가 막는다.
  - `WebShellViewTests`: T419의 링크 테스트 넷은 고치지 않았고 이제 `WebShell`이 delegate로 답한다. 뷰가 `start()`로 웹 출처를 여는 테스트 하나를 더했다.
- 2027-01-01: 로컬은 T419와 같이 `xcodebuild build-for-testing`으로 만든 테스트 번들을 `simctl launch`로 앱에 넣어 돌렸다(Xcode 26.6, 새로 만든 iPhone 17 iOS 26.5 시뮬레이터). 테스트 35개가 통과했고 다섯 번 돌려 모두 같았다. Release 빌드도 된다.
- 2027-01-01: 같은 방법으로 변이 29개를 돌렸고 모두 테스트가 실패했다.
  - 등록과 시작: 처리기 등록을 `start()`로 옮기기, 뷰가 `start()`를 부르지 않기, delegate를 달지 않기, `.newWindow` 분기 빠뜨리기
  - 받는 쪽: `isMainFrame` 빼기, 출처 대신 호스트만 견주기, 출처 검사 빼기, 보안 출처의 포트 0을 그대로 쓰기, 객체 본문을 JSON으로 바꿔 받기
  - 크기: 글자 수로 세기, UTF-16으로 세기, 상한을 `<`로, 상한 검사 빼기
  - Dispatcher: `jsonrpc` 검사 빼기, id 없는 이벤트에 답하기, 모르는 메서드에 답하지 않기, 던진 오류 코드를 -32603으로, 잘못된 params를 -32603으로, `initialize`가 params를 보지 않기, 능력을 `[]`로 고정, 능력에 `initialize` 넣기, `protocol` 2
  - 답: 성공에 `error: null`, 실패에 `result: null`, `busy`의 message 바꾸기
  - 보내는 쪽: 출처 검사 빼기, 호스트만 견주기, 이벤트 이름 바꾸기, WebView를 강하게 갖기
- 2027-01-01: `biome check`(경고 17개는 main과 같은 파일), `tsc -p scripts`, `lint:deps`, `check-pr-workflow-keys.test.ts`, `pr-check-steps.test.ts` 통과. TypeScript 코드는 바꾸지 않았다.
- 2027-01-02: 리뷰 제안을 반영했다.
  - 처리기 이름 검사: `Dispatcher.conflictingMethod(in:)`를 더하고 `init`이 `precondition`으로 멈춘다. 검사를 항상 nil로, `initialize` 검사 빼기, 중복 검사 빼기, 바로 앞 이름만 빼고 보기의 변이 넷을 새 테스트가 잡았다. 멈춤 자체는 시험하지 않는다.
  - WebKit 테스트: CI run 53155127686에서 WebKit 테스트가 모두 같은 순간에 시작해 13~19초에 끝났다. 동기 테스트인 `startsOnTheWebOrigin`도 8.9초였다. 한 테스트의 일이 아니라 같은 main actor를 나눠 쓴 기다림이다.
    Swift Testing은 테스트를 기본으로 함께 돌리고, `.serialized`는 붙인 묶음과 그 안에 든 묶음의 테스트를 하나씩 돌린다([Running tests serially or in parallel](https://developer.apple.com/documentation/testing/parallelization)). 그래서 두 WebKit 묶음을 `@Suite(.serialized) enum WebKitTests` 안에 넣었다. 기한(20초)은 늘리지 않았다. 늘리면 함께 도는 테스트가 늘 때 다시 닿는다.
  - 로컬 simctl에서 WebKit 테스트가 하나씩 차례로 시작하고 끝나는 것을 로그로 봤다. 테스트 36개가 세 번 모두 통과했다(약 6초).
  - 문서: bridge "앱의 입구"에 문자열이 아닌 `id`와 이름 검사를, arch "iOS 앱 열기"에 처리기가 `WebShell`을 강하게 잡으면 생기는 순환을 적었다.
