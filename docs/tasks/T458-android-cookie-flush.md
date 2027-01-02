# T458 — Android 앱이 cookies.changed와 onStop에 쿠키를 디스크에 적는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

Android WebView는 쿠키를 곧바로 디스크에 적지 않는다. 그래서 설계(`docs/native-app-architecture.md`)는 `cookies.changed`를 받을 때, 표로 쿠키를 받은 뒤, `onStop`에서 `CookieManager.flush()`를 부르게 한다. 표 뒤의 것은 T451이 했고, 웹은 T457에서 `cookies.changed`를 보낸다.

## 작업 내용

- `bridge/Dispatcher.kt`: `id` 칸이 아예 없는 메시지(이벤트)는 등록한 이벤트 처리기를 `params`와 함께 부르고 답하지 않는다. 모르는 이벤트는 버린다. `id`가 있으면(숫자·`null` 포함) 이벤트로 보지 않는다. 문자열 `id`의 같은 이름은 메서드로 보고 -32601이다.
- `CookieManager.flush()`는 끝날 때까지 부른 스레드를 막으므로 메인 스레드에서 부르지 않는다(설계 문서). `AppGraph.writeCookies()`가 쿠키를 적는 전용 스레드로 넘긴다. 갱신이 네트워크를 기다리는 작업 스레드와 나눈다.
  - `WebShell`은 이벤트 처리기를 받는다. `MainActivity`가 `cookies.changed`에 `writeCookies`를 건다.
  - `MainActivity.onStop`과 `WebSessionOpener`(T451에서 메인 스레드에서 부르던 것)도 `writeCookies`를 부른다.
- iOS는 `WKWebsiteDataStore`가 스스로 적으므로 이 이벤트를 받지 않는다(지금처럼 버린다).

## 완료 기준

- [x] `DispatcherTest` 14건(JVM, 예시의 `cookies.changed`가 처리기를 `params`와 함께 부르고 답하지 않음, 모르는 이벤트·문자열·숫자·`null` `id`·`jsonrpc`가 틀린 경우 무시 포함)
- [x] 변이: `id` 칸 있음 대신 문자열이 아님으로 가르면 잡힌다
- [x] `testDebugUnitTest`, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug` 통과
- [ ] 에뮬레이터 확인 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 이벤트 처리와 flush를 더했다. JVM 시험과 빌드 통과.
- 2027-01-02: 리뷰 반영. 쿠키 적기를 전용 스레드로 옮기고 T451의 것도 같게 했다(R1). 이벤트 처리기가 `params`를 받는다(S1). 숫자·`null` `id` 시험을 더했다(S2).
