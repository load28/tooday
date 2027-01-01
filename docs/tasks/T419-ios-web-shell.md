# T419 — iOS 앱의 껍데기를 웹 출처만 여는 WebView로 만든다

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

[native-app-architecture.md](../native-app-architecture.md)는 iOS 앱을 설계했지만 `native/`가 없었다. 뒤의 iOS 작업(계정 클라이언트, 브리지,
로그인 화면)이 모두 프로젝트, CI, [여는 주소](../native-app-architecture.md#여는-주소)의 규칙에 기댄다.

## 작업 내용

- `native/ios/TooDay.xcodeproj`: 손으로 쓴 프로젝트. 소스 폴더가 `PBXFileSystemSynchronizedRootGroup`이라 Swift 파일을 더해도 프로젝트 파일이 바뀌지 않는다. iPhone 전용이고 버전은 `0.1.0`이다.
- `Config/`: 웹 출처 `WEB_ORIGIN`을 빌드 설정에서 받는다. `NSAllowsLocalNetworking`은 Debug plist에만 있다.
- `Links/WebOrigin.swift`: 스킴, 호스트, 포트로 읽은 출처. `http://localhost`는 Debug에서만 받는다. 설정이 틀리면 앱이 시작할 때 멈춘다.
- `Links/LinkPolicy.swift`: 주소와 프레임으로 열기, 밖으로 열기, 막기를 정하는 순수 함수.
- `WebShell/`: `WebNavigator`가 결정을 `WKNavigationDelegate`로 옮기고, `WebShellView`가 안전 영역 안에 WebView를 둔다.
- `.github/workflows/native.yml`: `native/ios/**`가 바뀐 PR과 main push에서 `macos-26`으로 테스트한다.
- `biome.json`에서 `native`를 빼고, `.gitignore`에 Xcode 산출물과 서명 키를 더한다.

User-Agent 표시, 브리지, 쿠키, 뒤로 가기, 오류 화면은 넣지 않았다.

기각한 대안:

| 대안 | 까닭 |
| --- | --- |
| xcodegen, Tuist | 도구를 설치해야 한다. 동기화되는 폴더로 충돌 문제가 풀린다 |
| SwiftUI `WebPage` | iOS 26부터다 |
| 주소의 글자 앞부분으로 견주기 | `https://app.example.com.evil.com`이 통과한다 |
| 오류 화면과 종료 복구를 함께 넣기 | 목적이 둘이 된다 |

## 완료 기준

- [x] `LinkPolicy`의 모든 줄과 실제 `WKWebView` 연결을 테스트한다
- [x] 아래 변이를 테스트가 잡는다
- [x] `biome check`, `typecheck`, `lint:deps`, `check-pr-workflow-keys.test.ts`, `pr-check-steps.test.ts` 통과
- [x] `xcodebuild test` 통과. CI run 53147025470(`macos-26`, Xcode 26.6)에서 테스트 15개가 통과했다. 로컬은 `simctl launch`로 대신 돌렸다

## 대화 기록

> **사용자**(2027-01-01): 자 이 지침을 이용해서 설계된 네이티브 앱 연동을 시작해보자

## 작업 로그

- 2027-01-01: Xcode 26.6으로 Debug와 Release를 시뮬레이터용으로 빌드했다. Release의 `Info.plist`에는 `NSAppTransportSecurity`가 없고 `WebOrigin`이 `https://app.example.com`이다.
- 2027-01-01: 로컬의 `xcodebuild test`는 테스트를 시작하지 못하고 약 6분 뒤 실패했다("The test runner hung before establishing connection"). macOS 27.2가
  Xcode 26.6의 `DTServiceHub`를 코드 서명 검사에서 거부한다(커널 로그 `com.apple.DTServiceHub disallowed without correct
  com.apple.private.amfi.version-restriction entitlement version`). 개발자 모드를 켜도 같았다. 그래서 `xcodebuild build-for-testing`으로 만든 같은 테스트 번들을 `simctl launch`로
  앱에 넣어 돌렸다. iPhone 17, iOS 26.5 시뮬레이터에서 테스트 15개가 통과했다.
- 2027-01-01: 같은 방법으로 변이 22개를 돌렸고 모두 실패했다.
  - 주소: 호스트를 `hasPrefix`·`hasSuffix`로, 주소 글자 앞부분으로 견주기, 포트나 스킴을 빼기, 호스트 소문자·기본 포트 맞추기를 빼기
  - 설정: 아무 호스트의 `http`, 경로, 사용자 이름을 받기
  - 결정: 하위 프레임을 밖으로 열기, 새 창 막기, `http`를 밖으로 열기
  - 연결: 델리게이트를 달지 않거나 붙들지 않기, 밖으로 열면서 `.allow`, 밖으로 열지 않기, 새 창을 같은 WebView에서 열지 않거나 `.allow`, 하위 프레임을 메인으로 보기, 막을 것을 `.allow`, `ignoresSafeArea`
- 2027-01-01: `localhost:3000`에 임시 정적 페이지를 띄우고 앱을 실행해, 페이지가 열리고 상태 표시줄과 홈 표시줄 자리가 비는 것을 화면으로 봤다. 실제 웹(`apps/web`)으로는 확인하지 않았다.
- 2027-01-01: 리뷰를 받아 둘을 고쳤다. 안전 영역은 `WebShellView`를 따로 띄우지 않고 앱이 실제로 띄운 창에서 검사한다. `http://localhost`는 `#if DEBUG`에서만 받는다.
  - 같은 방법으로 테스트 15개가 통과하고 변이 23개가 모두 실패했다. 안전 영역 변이는 `TooDayApp`에 `.ignoresSafeArea()`를 붙인 것과 아래쪽만 무시한 것 둘로 바꿨다.
  - Release 빌드에 `WEB_ORIGIN`을 `http://localhost:3000`으로 주면 시작할 때 `Fatal error`로 멈췄다. `https://app.example.com`이면 떴다. `#if DEBUG`를 뺀 변이는 `http://localhost:3000`에서도 떴다.
    CI는 Debug만 테스트해 이 조건은 손으로 확인한 것이다.
