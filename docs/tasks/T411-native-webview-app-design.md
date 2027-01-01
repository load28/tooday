# T411 — 네이티브 앱(WebView)을 설계한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

`README.md`의 구조도는 앱이 WebView로 `apps/web`을 띄운다고 적지만 저장소에 그 앱이 없다.
구조도에는 React Native로 적혀 있었으나, 사용자가 iOS·Android 네이티브 앱이라고 바로잡았다.
BFF에는 네이티브용 길(`X-Client: native`, Bearer)이 이미 있어, 앱이 이 길을 쓸지 웹의 쿠키를 쓸지부터 정해야 한다.

## 작업 내용

[docs/native-app-architecture.md](../native-app-architecture.md)에 설계를 쓴다. 코드는 바꾸지 않는다.

- 화면은 웹이 그리고 앱은 얇게 둔다(Swift `native/ios`, Kotlin `native/android`).
- 앱은 토큰을 갖지 않고 WebView의 httpOnly 쿠키를 쓴다.
- 브리지 계약은 `packages/shared`에 두고 비밀을 싣지 않는다.
- 쿠키 기록, 프로세스 종료, 뒤로 가기, 안전 영역, 딥링크를 앱이 맡는다.

기각한 대안은 설계 문서의 각 결정에 적었다. React Native(Expo)로 쓴 첫 설계는 사용자의 지시로 버렸다.
`README.md`와 인증 문서의 "RN" 표기도 네이티브 앱으로 고친다.

## 완료 기준

- [x] 세션, 브리지, 수명, 저장소 변경, 단계를 정했다
- [x] 결정마다 공식 문서나 소스의 근거가 있다
- [x] 재지 않은 것을 0단계의 물음으로 나눠 적었다

## 대화 기록

> **사용자**(2027-01-01): 네이티브 앱으로 웹뷰를 얀동하는것으로 설계해봐

> **Claude**: **화면과 로그인은 지금의 웹을 그대로 쓰고, 앱은 웹이 못 하는 일만 맡는 얇은 Expo 앱으로 설계했습니다.** BFF 코드는 바꾸지 않습니다. 공식 문서와 라이브러리 소스로만 확인했고, 실기기에서는 아직 재지 않았습니다. [중략] **첫 출시에 푸시 알림(마감 알림)을 넣을까요?** 넣기를 권합니다. Apple은 웹사이트를 다시 포장한 수준의 앱을 거절할 수 있습니다(심사 지침 4.2). 대신 BFF에 기기 등록과 발송 기능이 필요해 설계가 하나 더 늘어납니다. [중략]

> **사용자**(2027-01-01): 내가 말한건 rn이 아니라 ios 랑 안드로이드 네이티브 얍말허는거임

> **Claude**: 제가 README의 "React Native (WebView)"를 전제로 잘못 잡았습니다. Swift·Kotlin 네이티브 앱 기준으로 다시 설계하겠습니다. [중략]

## 작업 로그

- 2027-01-01: 저장소(인증, 쿠키, CSP, SSE, 안전 영역, Dockerfile)와 공식 문서(Expo, React Native, WebKit, Android, 스토어 정책),
  react-native-webview 14.0.1 배포본의 소스를 읽고 설계했다. 실기기와 시뮬레이터로는 아무것도 재지 않았다.
  Apple 심사 지침의 계정 삭제(5.1.1)와 소셜 로그인(4.8)은 요약으로만 확인해 문구를 인용하지 않았다.
- 2027-01-01: Swift·Kotlin 네이티브 앱으로 다시 설계했다. 브리지는 react-native-webview 대신 `WKScriptMessageHandler`와 `addWebMessageListener`를 쓰고,
  Android의 뒤로 가기는 웹에 묻는 대신 상태로 정한다. Apple과 Android 공식 문서를 읽었고 기기로는 재지 않았다.
