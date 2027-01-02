# T443 — iOS 앱이 숨은 WebView로 표를 웹 세션 쿠키로 바꾼다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

설계(`docs/native-bridge-design.md` 5절 "인증", "표")는 앱이 받은 표를 숨은 WebView가 `X-Web-Ticket` 헤더에 싣고 `GET /auth/web-session`(T430)으로 열게 한다.
BFF가 준 웹 세션 쿠키는 기본 쿠키 저장소에 남아 본 WebView가 바로 쓴다(T415 B).

## 작업 내용

- `Account/WebSessionOpener.swift`: `open(ticket:)`이 숨은 `WKWebView`로 BFF 출처의 `/auth/web-session`을 한 번 연다. 성공이면 `true`다.
  - 주소는 BFF 출처에 경로만 붙인다. 출처에 붙은 경로·쿼리·조각은 버린다.
  - 표는 요청 헤더에만 싣는다. 주소와 웹의 JS에 닿지 않는다.
  - 첫 요청 말고는 모든 이동을 막는다. 리다이렉트를 따라가면 표 헤더가 다른 출처로 나가기 때문이다(T415).
  - 성공은 `decidePolicyFor navigationResponse`에서 주 프레임의 같은 주소, 상태 200일 때만이다. `didFinish`는 빈 401에도 불려 성공을 뜻하지 않는다(T415).
  - 그 밖의 상태는 응답을 막고 곧바로 `false`다. 실패·프로세스 종료·10초 초과도 `false`다.
  - 쿠키 저장소는 본 WebView와 같은 `WKWebsiteDataStore.default()`를 쓴다. `nonPersistent()`이면 본 WebView에 전해지지 않는다(T415).
- 시험용 `LocalHTTPServer`: `Network`의 `NWListener`로 localhost에 빈 HTTP 응답을 낸다. 요청의 경로와 헤더를 적는다.
- 표를 받아 여는 흐름과 본 WebView 다시 열기는 다음 PR이다.

## 완료 기준

- [x] `WebSessionOpenerTests` 5종 7건: 헤더로 표를 싣고 쿠키가 남음, 401·429·500은 실패, 리다이렉트를 따르지 않음, 서버가 없으면 실패, 주소는 출처에 경로만
- [x] 로컬 `xcodebuild test`(Xcode 27.3, iPhone 17): 위 묶음 통과(시뮬레이터를 멈추기 전)
- [ ] 시뮬레이터 확인 보류: 변이 넷(리다이렉트 허용, 상태 안 봄, 헤더 없음, 쿼리 남김)을 돌리다 사용자 지시로 멈췄다. `.claude/pending-simulator-checks.md`(커밋하지 않는 임시 문서)에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

> **사용자**(2027-01-02): 지금 시뮬레이션 돌려서 확인하는것은 모두 스킵하자 로컬에서 하던거 왜냐하면 컴퓨터가 느려짐 그래서 그건 임시적으로 멈추고 다시 시작하라면 이전까지 작업했던 내용을 한번에 시뮬레이션 돌려서 확인해

## 작업 로그

- 2027-01-02: 숨은 WebView와 시험용 HTTP 서버를 만들었다. 묶음 시험 7건이 통과했고, 변이는 시뮬레이터를 멈춰 보류했다.
