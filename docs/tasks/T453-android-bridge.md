# T453 — Android 앱이 웹의 브리지 요청을 받아 답한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

웹은 Android에서 `window.tooday`의 `postMessage`로 보내고 그 객체의 `message` 이벤트로 받는다(T423). Android 앱은 아직 이 리스너가 없어 웹이 앱 밖으로 본다.
iOS는 T424가 `Dispatcher`와 `WebViewTransport`를 만들었다. 설계 `docs/native-bridge-design.md` 2절 "앱의 입구"의 Android 예시를 실제 코드로 옮긴다.

## 작업 내용

- `bridge/Dispatcher.kt`: JSON-RPC 요청을 받아 답을 만든다. 규칙은 iOS `Dispatcher`와 같다.
  - UTF-8로 65,536바이트를 넘거나, JSON이 아니거나, `jsonrpc`가 `"2.0"`이 아니거나, `id`가 없거나 문자열이 아니거나, `method`가 없으면 답하지 않는다.
  - `initialize`는 `{ protocol: 1, capabilities }`로 답한다. `capabilities`는 처리기의 이름이다. `protocol`이 숫자가 아니면 -32602다.
  - 모르는 메서드는 -32601, 처리기가 던지면 -32603이다. 오류 코드와 문구는 계약(`native-bridge.examples.json`)과 같다.
  - 처리기는 `reply`를 나중에, 다른 스레드에서 불러도 된다(네트워크 일). 한 요청에는 한 번만 답하고, 여러 스레드가 함께 답해도 지킨다(`AtomicBoolean`). 결과는 `JSONObject`만 받는다.
  - 처리기 이름이 겹치거나 `initialize`이면 만들 때 멈춘다.
- `WebShell`: `WebViewCompat.addWebMessageListener`로 `tooday`를 웹 출처에만 건다(첫 `loadUrl` 전). 주 프레임의 문자열 메시지만 받고, 답은 그 메시지의 `reply`로 보낸다. 앞 문서의 `reply`로 보낸 것은 오류 없이 버려진다(T420).
  - 답은 메인 스레드로 옮겨 `reply.postMessage`로 보낸다. `JavaScriptReplyProxy`는 메인 스레드에서만 부를 수 있다.
  - 출처 규칙(`WebOrigin.bridgeRule`)은 기본 포트면 `scheme://host`, 아니면 `scheme://host:port`다.
  - 처리기를 받는 인자를 더했다. 지금은 비어 있다. `session.renew`·`session.end`는 다음 PR이다.

## 완료 기준

- [x] `DispatcherTest` 12건(JVM, 두 스레드가 함께 답해도 한 번 포함): 예시의 모든 요청에 id로 답함, 이벤트에 답 없음, 오류 코드가 계약과 같음, 처리기를 알림, `protocol` 없음, 처리기 답, 나중에 한 번만 답, 던지면 -32603, 요청이 아닌 것 무시 다섯, UTF-8 한도, 겹치는 처리기
- [x] `WebOriginTest`: 출처 규칙이 기본 포트만 뗀다
- [x] `WebShellBridgeTest`(에뮬레이터용) 8건을 썼고 컴파일된다: `initialize`의 능력 목록, 처리기 답, 다른 출처·포트만 다른 출처에는 `window.tooday`가 없음, 같은 출처의 하위 프레임 무시, 문자열이 아닌 메시지 무시, 같은 문서에서 두 스레드가 답해도 하나만 도착, 다른 문서로 옮긴 뒤 늦은 답은 버려짐
- [x] `testDebugUnitTest` 전체, `lintDebug` 통과
- [ ] 에뮬레이터 실행 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 디스패처와 리스너를 만들었다. JVM 시험 통과, 에뮬레이터 시험은 컴파일만 했다.
- 2027-01-02: 리뷰 반영. 답을 메인 스레드로 옮기고 한 번만 답하기를 원자적으로 바꿨다(R1). 출처 규칙 JVM 시험과 에뮬레이터 시험 넷(S1), 설계 문서(S2), 결과를 `JSONObject`로 좁히기(S3).
- 2027-01-02: 리뷰 반영. 같은 문서에서 두 스레드가 함께 답해도 하나만 도착하는 에뮬레이터 시험을 더했다(S4).
