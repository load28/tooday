# T468 — 일괄 시뮬레이터 점검에서 나온 iOS 시험의 빈틈을 메운다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

2027-01-02 보류했던 시뮬레이터·에뮬레이터 확인을 한 번에 돌렸다. 바뀌지 않은 코드의 시험은 모두 통과했지만, 코드를 바꿔 보는 변이에서 시험이 잡지 못하거나 멈추는 곳과 흔들리는 시험이 나왔다.

## 작업 내용

- `AccountSessionTests`
  - 표를 받는 동안 로그아웃, 표를 다시 받기 전 갱신 중 다른 계정 로그인, 두 번째 표를 받는 동안 로그아웃 시험을 더했다. `webTicket`의 세대 확인 세 곳을 잡는다.
  - 409 재시도 사이 다른 계정 로그인 시험을 더했다. `renewOnce` 맨 앞의 세대 확인을 잡는다.
  - `concurrentRenewsSendOneRefresh`에 1분 제한을 두고, 풀어 줄 때 붙드는 것을 끈다. 한 번만 보내기를 빼면 멈추지 않고 실패한다.
- `AppModelBridgeTests.concurrentRenewalsShareOneTicket`: 붙든 표 요청을 모두 풀어 주고 1분 제한을 둔다. 한 번에 하나로 묶기를 빼면 멈추지 않고 실패한다.
- `LocalHTTPServer`: 답을 `.finalMessage`로 보내 연결을 끊기 전에 끝을 알린다. `anEarlierOpensTimeoutDoesNotEndTheNextOpen`이 15회 중 1회 3.2초에 실패하던 흔들림을 막는다(답을 보낸 직후 끊어 WebKit이 실패로 본 것으로 판단).

## 고치지 않은 것

- Android `WebShell`의 `main.post`를 빼도 시험이 잡지 못한다. API 36 WebView는 다른 스레드에서 `JavaScriptReplyProxy.postMessage`를 불러도 문제없이 보내 시험으로 볼 수 없다. 문서가 메인 스레드를 요구하므로 코드는 그대로 둔다.
- `theScreenCannotLeaveTheUpdateEvenFromAnUnguardedPath`는 `didSet` 변이를 못 잡지만 `staysBlockedWhenAWebOpeningInFlightFails`가 잡는다.

## 완료 기준

- [x] 위 변이 여섯(한 번만 보내기, `renewOnce` 맨 앞, `webTicket` 세 곳, `AppModel` 한 번에 하나로 묶기)이 시뮬레이터에서 실패로 잡힌다
- [x] `WebSessionOpenerTests`를 20회 되풀이해 모두 통과
- [x] iPhone 17 시뮬레이터에서 iOS 전체 시험 통과

## 대화 기록

> **사용자**(2027-01-02): 이제 로컬에서 시뮬레이션 테스트 해도 됨

## 작업 로그

- 2027-01-02: 일괄 점검 결과로 시험을 보강했다.
