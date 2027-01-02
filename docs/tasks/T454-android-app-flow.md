# T454 — Android 앱이 켤 때 로그인 화면과 웹 중 하나를 고르고, 로그인하면 웹 세션을 만든다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS의 T445와 같은 자리다. T446·T449~T453이 금고, BFF 클라이언트, 세션, 숨은 WebView, 로그인 화면, 브리지를 만들었지만 Android 앱은 아직 웹만 연다.

## 작업 내용

- `app/AppModel.kt`: 화면 상태(시작, 로그인, 웹 여는 중, 웹, 실패)를 고른다. 규칙은 iOS `AppModel`과 같다.
  - 시작: 앱 세션이 있으면 바로 웹, 없으면 로그인. 한 번만 시작하고 시작하는 중에 온 시작은 무시한다. Android는 앱을 지우면 앱 저장소도 지워져 처음 켠 표시가 필요 없다.
  - 로그인 뒤: "웹 여는 중"으로 바꾸고 표를 받는다. `SignedOut`이면 로그인, `Unavailable`이면 실패, 표가 오면 숨은 WebView로 웹 세션을 만들어 웹이나 실패로 간다.
  - 실패 화면의 "다시 시도"는 실패일 때만 표 받기부터 다시 한다.
  - 계정 일은 작업 스레드에서, 화면 바꾸기는 메인 스레드에서 한다(둘 다 `Executor`로 받아 JVM에서 바로 돌려 시험한다).
- `app/AppGraph.kt`: 실제 부품(Keystore 금고 `noBackupFilesDir/account`, `AccountApi`, `AccountSession`, `WebSessionOpener`, 작업 스레드)을 앱 프로세스에 하나만 둔다. 화면(Activity)이 다시 만들어져도 세션과 폐기 스레드가 늘지 않는다.
- `AppModel.close()`: 화면이 닫히면 모델을 닫는다. 닫힌 모델은 늦게 온 결과로 화면을 바꾸지 않고, 웹 세션 열기나 새 요청도 시작하지 않는다. 로그인 도중 뒤로 가기나 설정 변경으로 화면이 닫혀도 앱이 죽지 않는다.
- `MainActivity`: `AppGraph`를 받아 상태마다 진행 표시, 로그인 화면, 웹, 다시 시도를 안전 영역 컨테이너 안에 그린다. 웹을 벗어나면 `WebShell`을 버린다.
  - `BFF_ORIGIN`을 `WEB_ORIGIN`과 같은 규칙으로 읽는다.
- 에뮬레이터 시험(`MainActivityTest`, `ConfigurationChangeTest`)은 시작 전에 금고에 시험용 토큰을 넣어 웹으로 시작하게 하고, 웹이 뜰 때까지 기다린다.
- `docs/native-app-architecture.md`: Android 표에 `BFF_ORIGIN`과 `adb reverse tcp:3002`를 더했다(T449 리뷰의 후속).
- 하지 않는 것(다음 PR): 웹의 `session.renew`·`session.end` 처리기(iOS T447), 앞으로 나올 때 갱신(iOS T448).

## 완료 기준

- [x] `AppModelTest` 12건(JVM, 닫힌 모델이 늦은 표 결과·새 요청을 무시함, 웹 세션을 여는 중에 닫히면 성공·실패 어느 쪽에도 화면이 그대로, 시작 중에 닫히면 아무것도 보이지 않음 포함): 곧바로 웹, 로그인, 한 번만 시작, 시작 중 두 번째 무시, 로그인 뒤 "웹 여는 중"을 거쳐 웹, 표가 로그아웃, 표 실패와 다시 시도, 웹 세션 실패, 실패가 아닐 때 다시 시도 무시
- [x] `testDebugUnitTest`, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug`, `assembleRelease` 통과
- [ ] 에뮬레이터 실행 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 앱 흐름을 만들었다. JVM 9건과 빌드 통과.
- 2027-01-02: 리뷰 반영. 부품을 앱 프로세스에 하나만 두고(`AppGraph`), 화면이 닫히면 모델을 닫아 늦은 결과가 닫힌 화면과 닫힌 실행기에 닿지 않게 했다(R1). 시험 도우미와 import를 정리했다(S1).
- 2027-01-02: 리뷰 반영. 웹 세션을 여는 중·시작 중에 닫히는 경우를 시험한다(R2). `move`의 닫힘 확인을 빼면 잡힌다.
