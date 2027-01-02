# T447 — iOS 앱이 웹의 session.renew와 session.end에 답한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

웹은 세션이 없거나 끝나면 앱에 `session.renew`를 부르고(T432~T434), 로그아웃하면 `session.end`로 알린다(T428, T435).
iOS 앱은 아직 이 둘을 알리지 않아 웹이 앱 밖(`not-in-app`)으로 보고 `/login`으로 간다.
설계(`docs/native-bridge-design.md` 5절 "흐름"):

```
웹: 세션이 없거나 끝남 ──session.renew──▶ 앱: 앱 세션으로 표를 받는다
                                           ├ 됐다        → 숨은 WebView → { status: 'renewed' }
                                           ├ 401         → 토큰·사본·예약 알림을 지운다 → { status: 'signed-out' } → 네이티브 로그인 화면
                                           └ 연결 실패    → 오류 unavailable
```

## 작업 내용

- `AppModel.bridgeHandlers`: 두 메서드를 본 WebView의 브리지에 건다. `initialize`의 능력 목록에 둘이 함께 실린다(하나만 있으면 웹 세션이 되살아난다, 설계 5절).
- `session.renew` → `renewWebSession()`:
  - 웹 화면이 떠 있을 때만 한다. 아니면 `unavailable`이다.
  - 표를 받아 숨은 WebView로 웹 세션을 만든다. 되면 `renewed`다.
  - 앱 세션이 끝났으면(표가 `signedOut`) 네이티브 로그인 화면으로 바꾸고 `signed-out`으로 답한다. 금고는 `AccountSession`이 이미 지웠다.
  - 표를 못 받거나 웹 세션을 못 만들면 `unavailable` 오류다. 웹은 "다시 시도" 화면을 보인다.
  - 동시에 온 것은 하나로 묶는다. 방금 만든 웹 세션이 1분 안에 또 끝나면 다시 만들지 않고 `unavailable`이다(설계 5절).
- `session.end` → `endSession()`: 받는 즉시 `AccountSession.signOut()`으로 토큰과 키를 먼저 지우고(폐기 요청은 기다리지 않는다, T442) 네이티브 로그인 화면으로 바꾼 뒤 `ended`로 답한다.
  - 갱신 중에 `session.end`가 오면 로그아웃이 이긴다. 갱신은 표를 받은 뒤 화면이 바뀐 것을 보고 웹 세션을 만들지 않고 `signed-out`으로 답한다(T435 리뷰의 순서 조건).
- 사본·예약 알림은 아직 없어 지울 것이 없다.
- `WebShellView`가 처리기를 받아 `WebShell`에 넘긴다.

## 완료 기준

- [x] 시험을 썼다(실행은 보류): `AppModelBridgeTests` 11건(숨은 WebView가 열리는 중의 로그아웃, 실패한 갱신은 1분 제한을 걸지 않음, 새 표로 갱신, 로그아웃이면 `signed-out`과 로그인 화면, 표·세션 실패, 1분 안 다시 갱신 거절과 1분 뒤 허용, 웹이 아니면 거절, 동시 갱신 하나, 로그아웃, 갱신 중 로그아웃, 브리지가 두 메서드를 알리고 답함)
- [x] `build-for-testing` 통과(컴파일만)
- [ ] 시뮬레이터 실행 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 두 처리기를 만들었다. 컴파일만 확인했다.
- 2027-01-02: 리뷰 반영. 숨은 WebView가 열리는 동안 온 로그아웃 시험(S1)과 실패한 갱신이 1분 제한을 걸지 않는 시험(S2)을 더했다.
