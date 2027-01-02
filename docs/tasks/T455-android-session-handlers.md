# T455 — Android 앱이 웹의 session.renew와 session.end에 답한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS의 T447과 같은 자리다. 웹은 세션이 없거나 끝나면 `session.renew`를, 로그아웃하면 `session.end`를 부른다(T432~T435). Android 앱은 T453이 브리지를 만들었지만 처리기가 없어 웹이 앱 밖으로 본다.

## 작업 내용

- `AppModel.bridgeHandlers`: 두 메서드를 본 WebView의 브리지에 건다. `initialize`의 능력 목록에 둘이 함께 실린다.
- `session.renew` → `renewWebSession`: 규칙은 iOS `AppModel`(T447)과 같다.
  - 웹 화면이 떠 있을 때만 한다. 표를 받아 숨은 WebView로 웹 세션을 만들면 `renewed`다.
  - 앱 세션이 끝났으면(표가 `SignedOut`) 네이티브 로그인 화면으로 바꾸고 `signed-out`이다.
  - 표를 못 받거나 웹 세션을 못 만들면 `unavailable` 오류다. 실패는 1분 제한을 걸지 않는다.
  - 동시에 온 것은 하나로 묶는다. 방금 만든 웹 세션이 1분 안에 또 끝나면 `unavailable`이다.
  - 표를 받는 중이나 숨은 WebView가 열리는 중에 로그아웃(또는 화면 닫힘)이 오면 로그아웃이 이긴다. 웹 세션을 만들지 않거나 그 결과를 쓰지 않고 `signed-out`으로 답한다.
- `session.end` → `endSession`: 따로 두는 스레드(`AppGraph.ender`)에서 `AccountSession.signOut()`으로 토큰과 키를 먼저 지운다. 폐기 요청은 기다리지 않는다(T450). 그 뒤 로그인 화면으로 바꾸고 `ended`로 답한다. 갱신이 네트워크를 기다리는 작업 스레드와 나눠, 웹이 5초 안에 답을 받게 한다.
- `AppAccount.signOut`, `AppGraph.ender`를 더하고, `MainActivity`가 웹을 열 때 처리기를 `WebShell`에 넘긴다.

## 완료 기준

- [x] `AppModelBridgeTest` 12건(JVM): 새 표로 갱신, 로그아웃이면 `signed-out`과 로그인 화면, 표·세션 실패, 1분 안 거절·1분 뒤 허용, 실패는 제한을 걸지 않음, 웹이 아니면 거절, 동시 갱신 하나, 로그아웃, 숨은 WebView가 열리는 중·표를 받는 중 로그아웃, 브리지가 두 메서드를 알리고 답함, 실패는 브리지에서 코드 1(`unavailable`)
- [x] 변이 다섯(묶기, 1분 제한, 표 뒤 화면 확인, 열기 뒤 화면 확인, 로그아웃 뒤 로그인 화면)이 각각 잡힌다
- [x] `testDebugUnitTest`, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug` 통과
- [ ] 에뮬레이터 확인 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 두 처리기를 만들었다. JVM 12건과 빌드 통과, 변이 다섯이 잡혔다.
