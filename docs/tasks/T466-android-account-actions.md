# T466 — Android 앱 세션이 비밀번호 변경과 계정 삭제를 부른다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS의 T464와 같은 자리다. `account.open`(T463)의 Android 화면이 쓸 계정 명령이 없다. 화면과 브리지는 다음 태스크에서 잇는다.

## 작업 내용

- `AccountApi.changePassword`·`deleteAccount`: Bearer와 `X-Client: native`로 부른다. 변경의 답에 쓸 수 있는 토큰이 없으면 `Malformed`다.
- `AccountSession.changePassword`: 받은 토큰을 로그인처럼 새 세대로 적는다. 변경 전에 떠난 갱신이 늦게 끝나도 새 토큰을 덮거나 지우지 못한다. 변경 중 로그아웃하면 새 토큰을 버리고 그 토큰으로도 폐기를 청한 뒤 `AccountSignedOutException`을 던진다.
- `AccountSession.deleteAccount`: 성공하면 새 세대로 토큰과 키를 지운다. 삭제 전에 떠난 갱신이 토큰을 되살리지 못한다. 삭제 중 다른 계정으로 로그인했으면 그 토큰은 지우지 않는다. 로그아웃 요청은 보내지 않는다.
- 세대와 첫 토큰을 한 잠금 안에서 함께 읽어, 그 사이 다른 계정으로 로그인해도 새 계정 토큰으로 보내지 않는다.
- 401이면 한 번 갱신하고 다시 보낸다. 첫 요청을 기다리는 사이 다른 계정으로 로그인했으면 갱신하지 않는다. 갱신이 로그아웃이면 `AccountSignedOutException`, 서버에 닿지 못하거나 다시 보낸 요청도 401이면 `Unavailable`이다. 갱신하는 사이 다른 계정으로 로그인하면 다시 보내지 않는다.

## 완료 기준

<<<<<<< HEAD
- [x] `AccountApiTest`(요청 모양, 토큰 없는 답, 거절 코드, 삭제), `AccountSessionTest`의 계정 명령 시험 15건
- [x] JVM 시험 전체, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug`, `assembleRelease` 통과. 이번 변경은 JVM에서 도는 세션 코드뿐이라 에뮬레이터 시험은 돌리지 않았다. 변이 일곱(변경·삭제의 새 세대, 세대 확인 둘, 다시 보낼 때 세대 확인, 두 번째 401, 버린 토큰 폐기)이 잡혔다
=======
- [x] `AccountApiTest`(요청 모양, 토큰 없는 답, 거절 코드, 삭제), `AccountSessionTest`의 계정 명령 시험 16건
- [x] JVM 시험 전체, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug`, `assembleRelease` 통과. 이번 변경은 JVM에서 도는 세션 코드뿐이라 에뮬레이터 시험은 돌리지 않았다. 변이 여덟(변경·삭제의 새 세대, 세대 확인 둘, 갱신 전 세대 확인, 다시 보낼 때 세대 확인, 두 번째 401, 버린 토큰 폐기)이 잡혔다
>>>>>>> origin/main

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: iOS T464 리뷰에서 나온 것을 미리 반영해 만들었다.
- 2027-01-02: 리뷰 반영. 세대와 첫 토큰을 함께 읽고(R1), 첫 요청 중 로그인이면 갱신하지 않는지 시험했다(S1). 확인에 `assembleRelease`를 더했다(S2).
