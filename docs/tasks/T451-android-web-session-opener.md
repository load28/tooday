# T451 — Android 앱이 숨은 WebView로 표를 웹 세션 쿠키로 바꾼다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS의 T443과 같은 자리다. 설계(`docs/native-bridge-design.md` 5절 "표")는 Android가 숨은 WebView에서 `loadUrl(url, headers)`로 표를 `X-Web-Ticket` 헤더에 싣고 `GET /auth/web-session`(T430)을 열게 한다.
Android WebView의 쿠키 저장소(`CookieManager`)는 앱 안의 WebView가 함께 쓴다(T420 B).

## 작업 내용

- `account/WebSessionLoad.kt`: 콜백을 받아 성공인지 정하는 순수한 판정. T420에서 잰 규칙을 따른다.
  - `onPageFinished`는 빈 401과 막은 리다이렉트에도 불려 성공을 뜻하지 않는다.
  - 성공은 그 앞에 `shouldOverrideUrlLoading`(리다이렉트)과 주 프레임의 `onReceivedHttpError`·`onReceivedError`가 한 번도 없고, 끝난 주소가 표 주소일 때뿐이다.
  - 첫 결과만 남긴다. 시간 제한이 먼저 오면 실패다.
  - 주소는 BFF 주소 뒤에 `/auth/web-session`을 잇는다(iOS·`AccountApi`와 같다).
- `account/WebSessionOpener.kt`: 주 스레드에서 숨은 `WebView`를 만들어 표를 헤더에 싣고 연다.
  - JS와 파일 접근을 끈다. 모든 이동(리다이렉트 포함)을 막는다. 표 헤더가 다른 곳으로 따라가지 않는다.
  - 연결 오류(`onReceivedError`)와 렌더러 종료(`onRenderProcessGone`, 앱이 같이 죽지 않게 `true`를 돌려준다)는 곧바로 실패로 끝낸다. HTTP 오류는 표시만 해 두고 뒤이어 오는 `onPageFinished`에서 실패로 끝낸다. 10초가 지나면 실패다.
  - 끝나면 WebView를 버린다. 성공이면 `CookieManager.flush()`로 쿠키를 디스크에 적는다.
- 부르는 곳(앱 흐름)은 다음 PR이다.

## 완료 기준

- [x] `WebSessionLoadTest` 7건(JVM): 성공, 막은 리다이렉트 뒤 끝남, 주 프레임 HTTP 오류, 다른 주소·주소 없음, 첫 결과만, 결과 없음, 주소 잇기
- [x] `WebSessionOpenerTest`(에뮬레이터용) 6건을 썼고 컴파일된다: 헤더로 표·쿠키가 남음, 401·429·500 실패, 리다이렉트를 따르지 않음, 표 주소로 되돌아오는 리다이렉트도 실패(T420의 경우), 답하지 않으면 시간 제한으로 실패, 서버가 없으면 실패
- [ ] 에뮬레이터 실행 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 판정과 숨은 WebView를 만들었다. JVM 7건 통과, 에뮬레이터 시험은 보류했다.
- 2027-01-02: 리뷰 반영. 표 주소로 되돌아오는 리다이렉트 시험(R1), 답하지 않는 서버의 시간 제한 시험(R2), 렌더러 종료 처리(S1), 문서 문장(S2)을 고쳤다.
